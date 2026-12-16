"""Queue an analysis as a Task and commit its result as an immutable Artifact.

Execution stays on the completed Dataset. The input snapshot is fixed when
the Task is created. This local worker does not implement lease retry: a Task
still running at startup becomes failed and does not gain a complete Artifact.
"""

import hashlib
import json
import os
import re
import sqlite3
from contextlib import closing
from threading import Event, Thread
from uuid import uuid4

from .analysis_workbench import Selection
from .dataset import sync_directory, utc_now, write_synced
from .signal_analysis import MAX_FFT, MAX_SAMPLES, VERSION, AnalysisError

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_KEY = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")
_TASK_TYPES = {"statistics": "analysis.statistics", "fft": "analysis.fft", "compare": "analysis.compare"}
_ARTIFACT_TYPES = {"statistics": "table", "fft": "spectrum", "compare": "table"}
_ARTIFACT_LIMIT = 100 * 1024 * 1024


class JobError(Exception):
    def __init__(self, status, code, category, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.category = category


class AnalysisJobs:
    def __init__(self, workbench, project_id):
        if not _UUID.fullmatch(project_id):
            raise ValueError("Project ID must be a UUID")
        self.workbench = workbench
        self.project_id = project_id
        self.workspace = workbench.store.workspace
        self.database = workbench.database
        self.root = self.workspace / "projects" / project_id / "artifacts"
        self._stop = Event()
        self._thread = None
        self._prepare()
        self._recover()

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = Thread(target=self._loop, name="analysis-task", daemon=True)
        self._thread.start()

    def close(self):
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)

    def submit(self, request, idempotency_key):
        if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
            raise JobError(422, "REQUEST_REJECTED", "validation", "Idempotency-Key is required")
        tool, count, primary, secondary, options = self.workbench._snapshot(request)
        canonical = json.dumps(request, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        request_hash = _sha256(canonical.encode())
        with self._db() as connection:
            found = connection.execute(
                """SELECT request_hash, acceptance FROM idempotency
                   WHERE project_id=? AND idempotency_key=?""",
                (self.project_id, idempotency_key),
            ).fetchone()
            prior = dict(found) if found else None
        if prior:
            if prior["request_hash"] != request_hash:
                raise JobError(409, "IDEMPOTENCY_KEY_REUSED", "conflict",
                               "Idempotency key was reused with a different request")
            return json.loads(prior["acceptance"])
        snapshot = _freeze(tool, count, primary, secondary, options)
        task_id, analysis_run_id, correlation_id = (str(uuid4()) for _ in range(3))
        acceptance = {
            "analysis_run_id": analysis_run_id, "correlation_id": correlation_id,
            "status": "queued", "task_id": task_id,
        }
        with self._db() as connection, connection:
            connection.execute(
                """INSERT INTO tasks (
                       task_id, analysis_run_id, project_id, task_type, status, snapshot,
                       snapshot_hash, request_json, idempotency_key, correlation_id, created_at
                   ) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)""",
                (task_id, analysis_run_id, self.project_id, _TASK_TYPES[tool], json.dumps(snapshot),
                 _sha256(json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode()),
                 canonical, idempotency_key, correlation_id, utc_now()),
            )
            connection.execute(
                """INSERT INTO idempotency (project_id, idempotency_key, request_hash, acceptance)
                   VALUES (?, ?, ?, ?)""",
                (self.project_id, idempotency_key, request_hash,
                 json.dumps(acceptance, sort_keys=True)),
            )
        return acceptance

    def get_task(self, task_id):
        row = self._task_row(task_id)
        if row is None:
            raise LookupError("Task unavailable")
        return _task_dto(row, self._complete_artifact(task_id))

    def get_run(self, analysis_run_id):
        with self._db() as connection:
            found = connection.execute(
                "SELECT * FROM tasks WHERE analysis_run_id=? AND project_id=?",
                (analysis_run_id, self.project_id),
            ).fetchone()
            row = dict(found) if found else None
        if row is None:
            raise LookupError("Analysis run unavailable")
        task = _task_dto(row, self._complete_artifact(row["task_id"]))
        return {
            "analysis_run_id": row["analysis_run_id"], "task_id": row["task_id"],
            "status": task["status"], "snapshot": json.loads(row["snapshot"]),
            "snapshot_hash": row["snapshot_hash"], "artifact_id": _artifact_id(task),
            "correlation_id": row["correlation_id"],
        }

    def list_runs(self):
        with self._db() as connection:
            rows = connection.execute(
                """SELECT tasks.*, artifacts.artifact_id AS published_artifact_id
                   FROM tasks LEFT JOIN artifacts
                     ON artifacts.task_id=tasks.task_id AND artifacts.lifecycle_status='complete'
                   WHERE tasks.project_id=?
                   ORDER BY tasks.created_at DESC, tasks.task_id DESC LIMIT 50""",
                (self.project_id,),
            ).fetchall()
            copied = [dict(row) for row in rows]
        listed = []
        rows = copied
        for row in rows:
            snapshot = json.loads(row["snapshot"])
            listed.append({
                "analysis_run_id": row["analysis_run_id"], "task_id": row["task_id"],
                "status": row["status"], "tool": snapshot["tool"],
                "artifact_id": row["published_artifact_id"],
            })
        return listed

    def get_artifact(self, artifact_id):
        row = self._artifact_row(artifact_id)
        if row is None:
            raise LookupError("Artifact unavailable")
        return _artifact_dto(row)

    def read_content(self, artifact_id):
        row = self._artifact_row(artifact_id)
        if row is None or row["lifecycle_status"] != "complete":
            raise LookupError("Completed Artifact unavailable")
        path = self._contained(row["storage_ref"])
        content = path.read_bytes()
        if len(content) != row["byte_size"] or _sha256(content) != row["content_hash"]:
            raise JobError(409, "ARTIFACT_HASH_MISMATCH", "integrity",
                           "Artifact content does not match its recorded hash")
        manifest = json.loads((path.parent / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("content_hash") != row["content_hash"] or manifest.get("byte_size") != row["byte_size"]:
            raise JobError(409, "ARTIFACT_HASH_MISMATCH", "integrity",
                           "Artifact manifest does not match its content")
        return content, row["media_type"]

    def _loop(self):
        while not self._stop.is_set():
            if not self._run_once():
                self._stop.wait(0.02)

    def _run_once(self):
        claimed = self._claim()
        if claimed is None:
            return False
        task_id, analysis_run_id, correlation_id, request = claimed
        try:
            summary = self.workbench.run(
                request, result_id=analysis_run_id, task_id=task_id, correlation_id=correlation_id,
            )
            artifact_id = self._publish(task_id, analysis_run_id, summary)
        except JobError as exc:
            self._finish_task(task_id, "failed", exc.code, str(exc), None)
            return True
        except Exception as exc:
            code = exc.code if isinstance(exc, AnalysisError) else (
                "TASK_INPUT_INVALID" if isinstance(exc, ValueError) else "ANALYSIS_FAILED")
            message = str(exc) if isinstance(exc, (AnalysisError, ValueError)) else "Analysis failed"
            self._finish_task(task_id, "failed", code, message, None)
            return True
        self._finish_task(task_id, "succeeded", None, None, artifact_id)
        return True

    def _claim(self):
        with self._db() as connection, connection:
            row = connection.execute(
                """SELECT task_id, analysis_run_id, correlation_id, request_json FROM tasks
                   WHERE project_id=? AND status='queued'
                   ORDER BY created_at, task_id LIMIT 1""",
                (self.project_id,),
            ).fetchone()
            if row is None:
                return None
            updated = connection.execute(
                """UPDATE tasks SET status='running', started_at=?
                   WHERE task_id=? AND status='queued'""",
                (utc_now(), row["task_id"]),
            )
            if updated.rowcount != 1:
                return None
            claimed = (row["task_id"], row["analysis_run_id"], row["correlation_id"], row["request_json"])
        return claimed[0], claimed[1], claimed[2], json.loads(claimed[3])

    def _publish(self, task_id, analysis_run_id, summary):
        artifact_id = str(uuid4())
        payload = dict(summary)
        payload["artifact_id"] = artifact_id
        if summary.get("series_count"):
            payload["bins"] = _collect_bins(self.workbench, analysis_run_id, summary["series_count"])
        content = json.dumps(payload, allow_nan=False, sort_keys=True).encode()
        if len(content) > _ARTIFACT_LIMIT:
            raise JobError(413, "ARTIFACT_SIZE_LIMIT_EXCEEDED", "resource_exhausted",
                           "Artifact exceeds the size limit")
        tool = summary["tool"]
        source_refs = [{
            "type": "dataset", "id": source["dataset_id"], "version": None,
            "content_hash": source["manifest_hash"],
        } for source in summary["sources"]]
        generator = {"name": tool, "version": VERSION, "parameters": summary["parameters"]}
        self._commit_files(artifact_id, content, source_refs, generator)
        with self._db() as connection, connection:
            connection.execute(
                """INSERT INTO artifacts (
                       artifact_id, project_id, task_id, analysis_run_id, artifact_type, title,
                       media_type, storage_ref, content_hash, byte_size, lifecycle_status,
                       source_refs, generator, created_at, completed_at
                   ) VALUES (?, ?, ?, ?, ?, ?, 'application/json', ?, ?, ?, 'complete', ?, ?, ?, ?)""",
                (artifact_id, self.project_id, task_id, analysis_run_id, _ARTIFACT_TYPES[tool],
                 f"{tool} {analysis_run_id}", f"projects/{self.project_id}/artifacts/{artifact_id}/content",
                 _sha256(content), len(content), json.dumps(source_refs), json.dumps(generator),
                 utc_now(), utc_now()),
            )
        return artifact_id

    def _commit_files(self, artifact_id, content, source_refs, generator):
        final = self.root / artifact_id
        if final.exists():
            raise JobError(409, "ARTIFACT_IMMUTABLE", "conflict", "Completed Artifact cannot be replaced")
        staging = self.root / ".staging" / artifact_id
        staging.mkdir(parents=True, exist_ok=False)
        content_path = staging / "content"
        write_synced(content_path, content)
        digest = _sha256(content)
        manifest = {
            "artifact_id": artifact_id, "byte_size": len(content), "completed_at": utc_now(),
            "content_hash": digest, "generator": generator, "media_type": "application/json",
            "schema_version": "1.0", "source_refs": source_refs,
        }
        write_synced(staging / "manifest.json", json.dumps(manifest, sort_keys=True).encode())
        sync_directory(staging)
        final.parent.mkdir(parents=True, exist_ok=True)
        os.rename(staging, final)
        sync_directory(final.parent)
        reread = (final / "content").read_bytes()
        if reread != content or _sha256(reread) != digest:
            raise JobError(409, "ARTIFACT_HASH_MISMATCH", "integrity", "Artifact commit could not be verified")

    def _finish_task(self, task_id, status, code, message, artifact_id):
        with self._db() as connection, connection:
            connection.execute(
                """UPDATE tasks SET status=?, finished_at=?, error_code=?, error_message=?, artifact_id=?
                   WHERE task_id=? AND status='running'""",
                (status, utc_now(), code, message, artifact_id, task_id),
            )

    def _recover(self):
        with self._db() as connection, connection:
            running = connection.execute(
                "SELECT task_id FROM tasks WHERE project_id=? AND status='running'",
                (self.project_id,),
            ).fetchall()
            for (task_id,) in running:
                artifact = connection.execute(
                    """SELECT artifact_id FROM artifacts
                       WHERE task_id=? AND lifecycle_status='complete'""",
                    (task_id,),
                ).fetchone()
                if artifact:
                    connection.execute(
                        """UPDATE tasks SET status='succeeded', finished_at=?, artifact_id=?
                           WHERE task_id=? AND status='running'""",
                        (utc_now(), artifact[0], task_id),
                    )
                else:
                    connection.execute(
                        """UPDATE tasks SET status='failed', finished_at=?, error_code='TASK_INTERRUPTED',
                           error_message='Interrupted analysis' WHERE task_id=? AND status='running'""",
                        (utc_now(), task_id),
                    )

    def _prepare(self):
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / ".staging").mkdir(exist_ok=True)
        with self._db() as connection, connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS tasks (
                       task_id TEXT PRIMARY KEY, analysis_run_id TEXT NOT NULL UNIQUE,
                       project_id TEXT NOT NULL, task_type TEXT NOT NULL, status TEXT NOT NULL,
                       snapshot TEXT NOT NULL, snapshot_hash TEXT NOT NULL, request_json TEXT NOT NULL,
                       idempotency_key TEXT NOT NULL, correlation_id TEXT NOT NULL,
                       artifact_id TEXT, error_code TEXT, error_message TEXT,
                       created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS idempotency (
                       project_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
                       request_hash TEXT NOT NULL, acceptance TEXT NOT NULL,
                       PRIMARY KEY (project_id, idempotency_key)
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS artifacts (
                       artifact_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, task_id TEXT NOT NULL,
                       analysis_run_id TEXT NOT NULL, artifact_type TEXT NOT NULL, title TEXT NOT NULL,
                       media_type TEXT NOT NULL, storage_ref TEXT NOT NULL, content_hash TEXT NOT NULL,
                       byte_size INTEGER NOT NULL, lifecycle_status TEXT NOT NULL,
                       source_refs TEXT NOT NULL, generator TEXT NOT NULL,
                       created_at TEXT NOT NULL, completed_at TEXT
                   )"""
            )

    def _db(self):
        connection = sqlite3.connect(self.database, timeout=5)
        connection.row_factory = sqlite3.Row
        return closing(connection)

    def _task_row(self, task_id):
        with self._db() as connection:
            found = connection.execute(
                "SELECT * FROM tasks WHERE task_id=? AND project_id=?",
                (task_id, self.project_id),
            ).fetchone()
            return dict(found) if found else None

    def _artifact_row(self, artifact_id):
        if not _UUID.fullmatch(artifact_id or ""):
            return None
        with self._db() as connection:
            found = connection.execute(
                "SELECT * FROM artifacts WHERE artifact_id=? AND project_id=?",
                (artifact_id, self.project_id),
            ).fetchone()
            return dict(found) if found else None

    def _complete_artifact(self, task_id):
        with self._db() as connection:
            found = connection.execute(
                """SELECT * FROM artifacts
                   WHERE task_id=? AND lifecycle_status='complete'""",
                (task_id,),
            ).fetchone()
            return dict(found) if found else None

    def _contained(self, storage_ref):
        parts = storage_ref.split("/")
        expected = ["projects", self.project_id, "artifacts"]
        if parts[:3] != expected or len(parts) != 5 or not _UUID.fullmatch(parts[3]) or parts[4] != "content":
            raise JobError(422, "REQUEST_REJECTED", "validation", "Artifact storage reference rejected")
        path = self.workspace.joinpath(*parts)
        if path.is_symlink() or not path.resolve().is_relative_to(self.root.resolve()):
            raise JobError(422, "REQUEST_REJECTED", "validation", "Artifact storage reference rejected")
        return path


def _freeze(tool, count, primary, secondary, options):
    sources = [_source(primary, count)]
    if secondary:
        sources.append(_source(secondary, count))
    return {
        "algorithm_version": VERSION, "parameters": options,
        "quality_policy": {"include": [0]},
        "resource_limits": {"max_nfft": MAX_FFT, "max_samples_per_selection": MAX_SAMPLES},
        "sources": sources, "tool": tool,
    }


def _source(selection: Selection, count):
    return {
        "channel_id": selection.channel_id, "count": count, "dataset_id": selection.dataset_id,
        "first": selection.first, "manifest_hash": selection.manifest_hash,
    }


def _task_dto(row, artifact):
    error = None
    if row["error_code"]:
        error = {"code": row["error_code"], "message": row["error_message"]}
    refs = []
    if artifact is not None:
        refs.append({
            "content_hash": artifact["content_hash"], "id": artifact["artifact_id"],
            "type": "artifact", "version": 1,
        })
    current = 1 if row["status"] == "succeeded" else 0
    return {
        "analysis_run_id": row["analysis_run_id"], "artifact_id": artifact["artifact_id"] if artifact else None,
        "correlation_id": row["correlation_id"], "created_at": row["created_at"], "error": error,
        "finished_at": row["finished_at"], "input_refs": _input_refs(json.loads(row["snapshot"])),
        "input_snapshot_hash": row["snapshot_hash"], "progress": {"current": current, "total": 1, "unit": "step"},
        "project_id": row["project_id"], "result_refs": refs, "schema_version": "1.0",
        "started_at": row["started_at"], "status": row["status"], "task_id": row["task_id"],
        "task_type": row["task_type"],
    }


def _input_refs(snapshot):
    return [{
        "content_hash": source["manifest_hash"], "id": source["dataset_id"],
        "type": "dataset", "version": None,
    } for source in snapshot["sources"]]


def _artifact_dto(row):
    return {
        "analysis_run_id": row["analysis_run_id"], "artifact_id": row["artifact_id"],
        "artifact_type": row["artifact_type"], "artifact_version": 1, "byte_size": row["byte_size"],
        "completed_at": row["completed_at"], "content_hash": row["content_hash"],
        "created_at": row["created_at"], "generator": json.loads(row["generator"]),
        "lifecycle_status": row["lifecycle_status"], "media_type": row["media_type"],
        "project_id": row["project_id"], "schema_version": "1.0",
        "source_refs": json.loads(row["source_refs"]), "storage_ref": row["storage_ref"],
        "task_id": row["task_id"], "title": row["title"],
    }


def _artifact_id(task):
    return task["result_refs"][0]["id"] if task["result_refs"] else None


def _collect_bins(workbench, analysis_run_id, count):
    bins = []
    offset = 0
    while offset < count:
        page = workbench.get_series(analysis_run_id, offset, min(512, count - offset))
        bins.extend(page["bins"])
        offset += 512
    return bins


def _sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()
