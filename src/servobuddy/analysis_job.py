"""TASK-004 application facade: Task Engine workers for analysis and reports."""

from __future__ import annotations

import json
from threading import Event, Thread
from uuid import uuid4

from .analysis_workbench import TOOLS, Selection, normalize_analysis_request
from .artifact_service import ArtifactService
from .dataset_export import export_csv_sidecar
from .errors import AppError
from .import_service import ImportService
from .report import render_analysis_report
from .signal_analysis import MAX_FFT, MAX_SAMPLES, VERSION, AnalysisError
from .dataset import _dataset_label, utc_now
from .task_engine import TaskEngine

# Compatibility alias used by existing tests and HTTP layer.
JobError = AppError


def _run_label(created_at):
    return _dataset_label(created_at)


_TOOL_TYPES = {tool: f"analysis.{tool}" for tool in (*TOOLS, "v15")}
_ARTIFACT_TYPES = {
    "response": "spectrum", "scatter": "table",
    "statistics": "table", "fft": "spectrum", "stft": "spectrum", "compare": "table",
    "correlation": "table", "transient": "table", "transform": "table", "workflow": "table",
}
ANALYSIS_TASK_TYPES = (*_TOOL_TYPES.values(), "analysis.workflow")
WORKER_ID = "local-analysis-worker-1"


class AnalysisJobs:
    def __init__(self, workbench, project_id):
        self.workbench = workbench
        self.project_id = project_id
        self.workspace = workbench.store.workspace
        self.database = workbench.database
        self.tasks = TaskEngine(self.database, project_id)
        self.artifacts = ArtifactService(self.workspace, project_id, self.database)
        self.imports = ImportService(workbench.store, project_id, self.tasks)
        self._stop = Event()
        self._thread = None
        self.tasks.recover_startup(self.artifacts.find_complete_for_task)

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = Thread(target=self._loop, name="task-engine-worker", daemon=True)
        self._thread.start()

    def close(self):
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)

    def submit(self, request, idempotency_key):
        normalized = normalize_analysis_request(request)
        tool, count, primary, secondary, options, quality_policy, resource_limits = (
            self.workbench._snapshot(normalized)
        )
        snapshot = _freeze(tool, count, primary, secondary, options, quality_policy, resource_limits)
        analysis_run_id = str(uuid4())
        return self.tasks.create(
            task_type=_TOOL_TYPES[tool],
            snapshot=snapshot,
            request=normalized,
            idempotency_key=idempotency_key,
            analysis_run_id=analysis_run_id,
        )

    def submit_workflow(self, request, idempotency_key):
        plan = self.workbench.workflow_snapshot(request)
        selection = Selection.parse(plan["input"])
        snapshot = {
            "tool": "workflow", "analysis_type": "workflow", "workflow": plan,
            "sources": [_source(selection, plan["count"])], "schema_version": 2,
        }
        return self.tasks.create(
            task_type="analysis.workflow",
            snapshot=snapshot,
            request=request,
            idempotency_key=idempotency_key,
            analysis_run_id=str(uuid4()),
        )

    def rerun(self, analysis_run_id, idempotency_key):
        """Submit a new run from a previous run's frozen request; the old result is untouched."""
        with self.tasks.connection() as connection:
            row = connection.execute(
                "SELECT task_type, request_json FROM tasks WHERE analysis_run_id=? AND project_id=?",
                (analysis_run_id, self.project_id),
            ).fetchone()
        if row is None or row["task_type"] not in ANALYSIS_TASK_TYPES:
            raise LookupError("Analysis run unavailable")
        request = json.loads(row["request_json"])
        if row["task_type"] == "analysis.workflow":
            return self.submit_workflow(request, idempotency_key)
        return self.submit(request, idempotency_key)

    def submit_report(self, request, idempotency_key):
        if not isinstance(request, dict):
            raise AppError(422, "REQUEST_REJECTED", "validation", "Report request must be an object")
        title = request.get("title")
        artifact_id = request.get("analysis_artifact_id")
        content_hash = request.get("analysis_content_hash")
        if not isinstance(title, str) or not 1 <= len(title) <= 200:
            raise AppError(422, "REQUEST_REJECTED", "validation", "Report title is required")
        artifact = self.artifacts.get(artifact_id)
        if artifact["lifecycle_status"] != "complete":
            raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Analysis Artifact must be complete")
        if not isinstance(content_hash, str) or content_hash != artifact["content_hash"]:
            raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Analysis Artifact hash mismatch")
        if artifact["artifact_type"] not in ("table", "spectrum"):
            raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Report requires an analysis Artifact")
        snapshot = {
            "title": title,
            "analysis_artifact_id": artifact_id,
            "analysis_content_hash": content_hash,
            "analysis_run_id": artifact.get("analysis_run_id"),
            "template_version": "servobuddy-report/1",
        }
        return self.tasks.create(
            task_type="artifact.create_report",
            snapshot=snapshot,
            request=request,
            idempotency_key=idempotency_key,
            recovery_policy="retry_if_idempotent",
        )

    def get_task(self, task_id):
        task = self.tasks.get_task(task_id)
        if task["artifact_id"]:
            artifact = self.artifacts.get(task["artifact_id"])
            task["result_refs"] = [{
                "type": "artifact", "id": artifact["artifact_id"], "version": 1,
                "content_hash": artifact["content_hash"],
            }]
        return task

    def cancel_task(self, task_id):
        return self.tasks.cancel(task_id)

    def get_run(self, analysis_run_id):
        with self.tasks.connection() as connection:
            found = connection.execute(
                """SELECT * FROM tasks WHERE analysis_run_id=? AND project_id=?""",
                (analysis_run_id, self.project_id),
            ).fetchone()
            row = dict(found) if found else None
        if row is None:
            raise LookupError("Analysis run unavailable")
        task = self.get_task(row["task_id"])
        return {
            "analysis_run_id": analysis_run_id, "task_id": task["task_id"],
            "status": task["status"], "snapshot": json.loads(row["snapshot"]),
            "snapshot_hash": task["input_snapshot_hash"], "artifact_id": task["artifact_id"],
            "correlation_id": task["correlation_id"],
        }

    def submit_import(self, request, idempotency_key):
        if not isinstance(request, dict):
            raise AppError(422, "REQUEST_REJECTED", "validation", "Import request must be an object")
        source_id = request.get("source_id")
        mapping = request.get("mapping")
        if not isinstance(source_id, str) or not isinstance(mapping, dict):
            raise AppError(422, "REQUEST_REJECTED", "validation", "source_id and mapping are required")
        return self.imports.commit(source_id, mapping, idempotency_key)

    def submit_export(self, request, idempotency_key):
        if not isinstance(request, dict):
            raise AppError(422, "REQUEST_REJECTED", "validation", "Export request must be an object")
        dataset_id = request.get("dataset_id")
        if not isinstance(dataset_id, str):
            raise AppError(422, "REQUEST_REJECTED", "validation", "dataset_id is required")
        # Ensure dataset exists and is complete before queueing.
        self.workbench.store.open_replay(dataset_id)
        snapshot = {"dataset_id": dataset_id, "format": "csv_sidecar"}
        return self.tasks.create(
            task_type="dataset.export",
            snapshot=snapshot,
            request=request,
            idempotency_key=idempotency_key,
            recovery_policy="retry_if_idempotent",
        )

    def list_runs(self):
        listed = []
        for task in self.tasks.list_tasks(task_types=(
            *ANALYSIS_TASK_TYPES, "artifact.create_report", "dataset.import", "dataset.export",
        )):
            if task["status"] == "discarded":
                continue
            tool = task["task_type"].rsplit(".", 1)[-1]
            if task["task_type"] == "artifact.create_report":
                tool = "report"
            listed.append({
                "analysis_run_id": task["analysis_run_id"], "task_id": task["task_id"],
                "status": task["status"], "tool": tool, "artifact_id": task["artifact_id"],
                "task_type": task["task_type"], "created_at": task["created_at"],
                "label": _run_label(task["created_at"]),
                "dataset_ids": [ref["id"] for ref in task["input_refs"] if ref["type"] == "dataset"],
            })
        return listed

    def discard_run(self, analysis_run_id):
        """Soft-delete a finished analysis run and cascade to its derived dataset output."""
        with self.tasks.connection() as connection:
            found = connection.execute(
                """SELECT * FROM tasks WHERE analysis_run_id=? AND project_id=?""",
                (analysis_run_id, self.project_id),
            ).fetchone()
            row = dict(found) if found else None
        if row is None:
            raise LookupError("Analysis run unavailable")
        if row["status"] == "discarded":
            return {
                "analysis_run_id": analysis_run_id, "status": "discarded",
                "discarded_datasets": [],
            }
        if row["status"] not in ("succeeded", "failed", "cancelled"):
            raise AppError(
                409, "RUN_NOT_DISCARDABLE", "conflict",
                "Only finished analysis runs can be discarded",
            )
        if row["task_type"] not in ANALYSIS_TASK_TYPES:
            raise AppError(
                422, "REQUEST_REJECTED", "validation",
                "Only analysis runs can be discarded from history",
            )

        discarded_datasets = []
        artifact_id = row.get("artifact_id")
        if artifact_id:
            try:
                payload, _media = self.artifacts.read_content(artifact_id)
                content = json.loads(payload.decode("utf-8"))
                derived = (content.get("metrics") or {}).get("derived") or {}
                dataset_id = derived.get("dataset_id")
                if isinstance(dataset_id, str) and dataset_id:
                    discarded_datasets.append(dataset_id)
            except (LookupError, AppError, ValueError, TypeError, json.JSONDecodeError, UnicodeDecodeError):
                pass
            try:
                self.artifacts.archive(artifact_id)
            except LookupError:
                pass

        for dataset_id in discarded_datasets:
            try:
                self.workbench.store.discard(dataset_id)
            except LookupError:
                pass

        with self.tasks.connection() as connection, connection:
            connection.execute(
                """UPDATE tasks SET status='discarded', finished_at=COALESCE(finished_at, ?)
                   WHERE task_id=? AND project_id=?""",
                (utc_now(), row["task_id"], self.project_id),
            )
        return {
            "analysis_run_id": analysis_run_id,
            "status": "discarded",
            "discarded_datasets": discarded_datasets,
        }

    def get_artifact(self, artifact_id):
        return self.artifacts.get(artifact_id)

    def read_content(self, artifact_id):
        return self.artifacts.read_content(artifact_id)

    def pending_events(self):
        return self.tasks.pending_outbox()

    def _db(self):
        return self.tasks.connection()

    def _commit_files(self, artifact_id, content, source_refs, generator):
        # Test hook for immutability checks against an already published Artifact.
        self.artifacts.replace_blocked(artifact_id)
        self.artifacts._write_files(artifact_id, content, "application/json", source_refs, generator)

    def _loop(self):
        while not self._stop.is_set():
            if not self._run_once():
                self._stop.wait(0.02)

    def _run_once(self):
        claimed = self.tasks.claim(WORKER_ID)
        if claimed is None:
            return False
        task = claimed["task"]
        attempt = claimed["attempt_number"]
        token = claimed["lease_token"]
        request = claimed["request"]
        try:
            self.tasks.heartbeat(task["task_id"], attempt, token)
            if task["task_type"] == "artifact.create_report":
                artifact_id = self._run_report(task, request)
            elif task["task_type"] == "dataset.import":
                artifact_id = self._run_import(task, claimed["snapshot"])
            elif task["task_type"] == "dataset.export":
                artifact_id = self._run_export(task, claimed["snapshot"])
            elif task["task_type"] == "analysis.workflow":
                artifact_id = self._run_analysis(task, request, workflow=True)
            else:
                artifact_id = self._run_analysis(task, request)
            self.tasks.complete(
                task["task_id"], attempt, token, artifact_id=artifact_id,
                result_refs=[{"type": "artifact", "id": artifact_id}],
            )
        except AppError as exc:
            retryable = exc.category in ("resource_exhausted", "timeout", "internal")
            self.tasks.fail(
                task["task_id"], attempt, token, code=exc.code, message=str(exc), retryable=retryable,
            )
        except AnalysisError as exc:
            self.tasks.fail(task["task_id"], attempt, token, code=exc.code, message=str(exc))
        except ValueError as exc:
            self.tasks.fail(
                task["task_id"], attempt, token, code="TASK_INPUT_INVALID", message=str(exc),
            )
        except Exception as exc:
            # Keep import/export failures distinct from analysis so the toolbar does not
            # show “低通滤波 · ANALYSIS_FAILED” after a bad dataset.import.
            task_type = str(task.get("task_type") or "")
            if task_type.startswith("dataset.import"):
                code, message = "IMPORT_FAILED", f"Import failed: {exc}"
            elif task_type.startswith("dataset.export"):
                code, message = "EXPORT_FAILED", f"Export failed: {exc}"
            else:
                code, message = "ANALYSIS_FAILED", f"Analysis failed: {exc}"
            self.tasks.fail(
                task["task_id"], attempt, token, code=code, message=message, retryable=True,
            )
        return True

    def _run_analysis(self, task, request, workflow=False):
        execute = self.workbench.run_workflow if workflow else self.workbench.run
        summary = execute(
            request,
            result_id=task["analysis_run_id"],
            task_id=task["task_id"],
            correlation_id=task["correlation_id"],
        )
        payload = dict(summary)
        if summary.get("series_count"):
            payload["bins"] = _collect_bins(self.workbench, task["analysis_run_id"], summary["series_count"])
        content = json.dumps(payload, allow_nan=False, sort_keys=True).encode()
        tool = summary["tool"]
        source_refs = [{
            "type": "dataset", "id": source["dataset_id"], "version": None,
            "content_hash": source["manifest_hash"],
        } for source in summary["sources"]]
        derived = summary["metrics"].get("derived")
        if derived:
            source_refs.append({"type": "dataset", "id": derived["dataset_id"], "version": None,
                                "content_hash": derived["manifest_hash"]})
        if workflow:
            origin = summary["workflow"]["request"]["input"]
            source_refs.insert(0, {"type": "dataset", "id": origin["dataset_id"], "version": None,
                                   "content_hash": origin["manifest_hash"]})
            source_refs.extend(
                {"type": "dataset", "id": node["output"]["dataset_id"], "version": None,
                 "content_hash": node["output"]["manifest_hash"]}
                for node in summary["workflow"]["nodes"] if "output" in node)
        unique = {}
        for ref in source_refs:
            unique.setdefault(ref["id"], ref)
        source_refs = list(unique.values())
        artifact = self.artifacts.commit(
            content=content,
            artifact_type=_ARTIFACT_TYPES["workflow" if workflow else tool],
            title=f"{'workflow→' if workflow else ''}{tool} {_run_label(task['created_at'])}",
            media_type="application/json",
            source_refs=source_refs,
            generator={"name": tool, "version": VERSION, "parameters": summary["parameters"]},
            task_id=task["task_id"],
            analysis_run_id=task["analysis_run_id"],
        )
        return artifact["artifact_id"]

    def _run_report(self, task, request):
        analysis_artifact_id = request["analysis_artifact_id"]
        expected_hash = request["analysis_content_hash"]
        meta = self.artifacts.get(analysis_artifact_id)
        if meta["content_hash"] != expected_hash:
            raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Analysis Artifact hash mismatch")
        content, _ = self.artifacts.read_content(analysis_artifact_id)
        analysis = json.loads(content)
        report = render_analysis_report(
            title=request["title"], analysis=analysis, analysis_artifact=meta,
        )
        artifact = self.artifacts.commit(
            content=report,
            artifact_type="report",
            title=request["title"],
            media_type="application/json",
            source_refs=[{
                "type": "artifact", "id": analysis_artifact_id, "version": 1,
                "content_hash": expected_hash,
            }],
            generator={"name": "artifact.create_report", "version": "servobuddy-report/1",
                       "parameters": {"title": request["title"]}},
            task_id=task["task_id"],
            analysis_run_id=task.get("analysis_run_id"),
        )
        return artifact["artifact_id"]

    def _run_import(self, task, snapshot):
        result = self.imports.execute_import(snapshot)
        content = json.dumps(result, allow_nan=False, sort_keys=True).encode()
        source_refs = [{
            "type": "import_source", "id": snapshot["source_id"], "version": None,
            "content_hash": snapshot["content_sha256"],
        }]
        if result.get("dataset_id"):
            source_refs.append({
                "type": "dataset", "id": result["dataset_id"], "version": None,
                "content_hash": result.get("manifest_hash"),
            })
        artifact = self.artifacts.commit(
            content=content,
            artifact_type="table",
            title=f"import {snapshot['source_id']}",
            media_type="application/json",
            source_refs=source_refs,
            generator={
                "name": "dataset.import",
                "version": snapshot.get("adapter_version", "0"),
                "parameters": {"adapter_name": snapshot.get("adapter_name")},
            },
            task_id=task["task_id"],
            analysis_run_id=task.get("analysis_run_id"),
        )
        return artifact["artifact_id"]

    def _run_export(self, task, snapshot):
        dataset_id = snapshot["dataset_id"]
        csv_bytes, sidecar_bytes, meta = export_csv_sidecar(self.workbench.store, dataset_id)
        payload = {
            "meta": meta,
            "csv_utf8": csv_bytes.decode("utf-8"),
            "sidecar": json.loads(sidecar_bytes),
        }
        content = json.dumps(payload, allow_nan=False, sort_keys=True).encode()
        replay = self.workbench.store.open_replay(dataset_id)
        artifact = self.artifacts.commit(
            content=content,
            artifact_type="export",
            title=f"export {dataset_id}",
            media_type="application/json",
            source_refs=[{
                "type": "dataset", "id": dataset_id, "version": None,
                "content_hash": replay.manifest["manifest_hash"]["value"],
            }],
            generator={"name": "dataset.export", "version": "servobuddy-csv-sidecar/1",
                       "parameters": {"format": "csv_sidecar"}},
            task_id=task["task_id"],
            analysis_run_id=task.get("analysis_run_id"),
        )
        return artifact["artifact_id"]


def _freeze(tool, count, primary, secondary, options, quality_policy, resource_limits):
    sources = [_source(primary, count)]
    if secondary:
        sources.append(_source(secondary, count))
    limits = {
        "max_nfft": MAX_FFT,
        "max_samples_per_selection": MAX_SAMPLES,
        **(resource_limits or {}),
    }
    return {
        "algorithm_version": VERSION,
        "parameters": options,
        "quality_policy": quality_policy,
        "resource_limits": limits,
        "sources": sources,
        "tool": tool,
        "analysis_type": tool,
        "schema_version": 2,
        "parameter_schema_version": 1,
    }


def _source(selection: Selection, count):
    return {
        "channel_id": selection.channel_id, "count": count, "dataset_id": selection.dataset_id,
        "first": selection.first, "manifest_hash": selection.manifest_hash,
    }


def _collect_bins(workbench, analysis_run_id, count):
    bins = []
    offset = 0
    while offset < count:
        page = workbench.get_series(analysis_run_id, offset, min(512, count - offset))
        bins.extend(page["bins"])
        offset += 512
    return bins
