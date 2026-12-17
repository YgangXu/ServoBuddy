"""A0 Data Import application service: Source → Probe → Preview → Map → Commit."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from .dataset import ensure_directory
from .dataset_export import mapping_from_sidecar
from .errors import AppError
from .import_adapters import probe_file, read_grid, read_table
from .import_layout import column_specs, looks_like_time_name, orient_grid, slice_data
from .import_normalize import build_channel_samples, channel_defs_from_mapping
from .task_engine import TaskEngine

_SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]{1,200}$")
_CHUNK = 4096


class ImportService:
    def __init__(self, store, project_id: str, tasks: TaskEngine | None = None):
        self.store = store
        self.project_id = project_id
        self.workspace = Path(store.workspace)
        self.imports_root = self.workspace / "imports"
        ensure_directory(self.imports_root)
        self.database = self.workspace / "imports.sqlite"
        self.tasks = tasks
        self._prepare()

    def _prepare(self):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS import_sources (
                    source_id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    relative_path TEXT NOT NULL,
                    content_sha256 TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    probe_json TEXT,
                    created_at TEXT NOT NULL
                )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS import_jobs (
                    job_id TEXT PRIMARY KEY,
                    source_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    mapping_json TEXT,
                    report_json TEXT,
                    dataset_id TEXT,
                    task_id TEXT,
                    created_at TEXT NOT NULL
                )"""
            )

    def register_source(self, *, filename: str, content: bytes) -> dict:
        if not isinstance(filename, str) or not _SAFE_NAME.fullmatch(filename):
            raise AppError(422, "IMPORT_FILENAME_INVALID", "validation",
                           "Filename must be a safe basename")
        if not isinstance(content, bytes) or not content:
            raise AppError(422, "IMPORT_CONTENT_INVALID", "validation", "Content is required")
        if len(content) > 64 * 1024 * 1024:
            raise AppError(422, "IMPORT_TOO_LARGE", "validation", "File exceeds 64 MiB limit")
        source_id = str(uuid4())
        digest = hashlib.sha256(content).hexdigest()
        relative = f"{source_id}/{filename}"
        target = self._contained(relative)
        ensure_directory(target.parent)
        with target.open("xb") as file:
            file.write(content)
        from .dataset import utc_now
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                """INSERT INTO import_sources
                   (source_id, filename, relative_path, content_sha256, size_bytes, probe_json, created_at)
                   VALUES (?, ?, ?, ?, ?, NULL, ?)""",
                (source_id, filename, relative, digest, len(content), utc_now()),
            )
        return {
            "source_id": source_id,
            "filename": filename,
            "content_sha256": digest,
            "size_bytes": len(content),
        }

    def probe(self, source_id: str) -> dict:
        source = self._source(source_id)
        path = self._contained(source["relative_path"])
        try:
            probe = probe_file(path, filename=source["filename"])
        except ValueError as exc:
            message = str(exc)
            lower = source["filename"].lower()
            if lower.endswith((".npy", ".npz")) or "NPY/NPZ" in message.upper():
                raise AppError(422, "IMPORT_FORMAT_UNSUPPORTED", "validation",
                               "NPY/NPZ are deferred to A0.1") from exc
            raise AppError(422, "IMPORT_PROBE_FAILED", "validation", message) from exc
        lower = source["filename"].lower()
        if lower.endswith((".npy", ".npz")):
            raise AppError(422, "IMPORT_FORMAT_UNSUPPORTED", "validation",
                           "NPY/NPZ are deferred to A0.1")
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                "UPDATE import_sources SET probe_json=? WHERE source_id=?",
                (json.dumps(probe), source_id),
            )
        return {"source_id": source_id, "content_sha256": source["content_sha256"], "probe": probe}

    def preview(self, source_id: str, mapping: dict | None = None) -> dict:
        probed = self.probe(source_id) if self._probe_json(source_id) is None else {
            "source_id": source_id,
            "content_sha256": self._source(source_id)["content_sha256"],
            "probe": self._probe_json(source_id),
        }
        probe = probed["probe"]
        mapping = dict(mapping or _default_mapping(probe))
        path = self._contained(self._source(source_id)["relative_path"])
        try:
            grid = read_grid(path, probe, mapping)
            oriented = orient_grid(grid, str(mapping.get("orientation") or "columns"))
            if mapping.pop("redetect_region", None):
                mapping = _mapping_for_grid(probe, oriented, mapping)
            rows = slice_data(oriented, mapping)
            columns = column_specs(oriented, mapping.get("header_row"))
        except ValueError as exc:
            raise AppError(422, "IMPORT_MAPPING_INVALID", "validation", str(exc)) from exc
        return {
            "source_id": source_id,
            "mapping": mapping,
            "row_count_preview": len(rows),
            "preview_rows": rows[:32],
            "grid_preview": oriented[:16],
            "columns": columns,
            "probe": probe,
        }

    def map(self, source_id: str, mapping: dict) -> dict:
        if not isinstance(mapping, dict):
            raise AppError(422, "IMPORT_MAPPING_INVALID", "validation", "Mapping must be an object")
        required = ("time_column", "channels")
        for key in required:
            if key not in mapping:
                raise AppError(422, "IMPORT_MAPPING_INVALID", "validation", f"Missing {key}")
        if not isinstance(mapping["channels"], list) or not mapping["channels"]:
            raise AppError(422, "IMPORT_MAPPING_INVALID", "validation", "channels required")
        # Sidecar-assisted product CSV: merge stable channel IDs when provided.
        if mapping.get("format") == "servobuddy_csv_sidecar" and "sidecar" not in mapping:
            raise AppError(422, "IMPORT_SIDECAR_REQUIRED", "validation",
                           "Product CSV import requires sidecar mapping metadata")
        preview = self.preview(source_id, mapping)
        return {
            "source_id": source_id,
            "mapping": mapping,
            "preview_rows": preview["preview_rows"][:8],
            "status": "mapped",
        }

    def validate(self, source_id: str, mapping: dict) -> dict:
        mapped = self.map(source_id, mapping)
        path = self._contained(self._source(source_id)["relative_path"])
        probe = self._probe_json(source_id)
        rows = read_table(path, probe, mapping)
        normalized = build_channel_samples(rows, mapping)
        report = {
            "source_id": source_id,
            "adapter_name": probe["adapter_name"],
            "adapter_version": probe["adapter_version"],
            "profile_compatible": normalized["profile_compatible"],
            "timebase": normalized["timebase"],
            "sample_count": len(normalized["times_ns"]),
            "channel_warnings": {
                name: list(dict.fromkeys(series["warnings"]))
                for name, series in normalized["channels"].items()
            },
            "quality_counts": {
                name: _count_qualities(series["qualities"])
                for name, series in normalized["channels"].items()
            },
            "ok_for_dataset": normalized["ok"],
            "sampling": _sampling_label(normalized["timebase"]),
        }
        override = normalized.get("mapping_override")
        if override:
            report["mapping_override"] = override
            report["suggested_sample_rate_hz"] = override.get("sample_rate_hz")
        if not normalized["ok"]:
            report["import_asset"] = {
                "status": "profile_incompatible",
                "analysis_not_ready": True,
                "reason": normalized["timebase"].get("reason"),
            }
            suggested = normalized["timebase"].get("suggested_sample_rate_hz")
            if suggested:
                report["suggested_sample_rate_hz"] = suggested
        return report

    def commit(self, source_id: str, mapping: dict, idempotency_key: str) -> dict:
        if self.tasks is None:
            raise AppError(500, "IMPORT_TASK_UNAVAILABLE", "internal", "Task engine is not configured")
        report = self.validate(source_id, mapping)
        # Persist the rate rebuild that made the Dataset valid (idempotent snapshot).
        effective_mapping = dict(mapping)
        override = report.get("mapping_override")
        if override:
            effective_mapping.update(override)
            effective_mapping.pop("auto_declared_rate", None)
        source = self._source(source_id)
        probe = self._probe_json(source_id)
        snapshot = {
            "source_id": source_id,
            "content_sha256": source["content_sha256"],
            "filename": source["filename"],
            "relative_path": source["relative_path"],
            "mapping": effective_mapping,
            "adapter_name": probe["adapter_name"],
            "adapter_version": probe["adapter_version"],
            "validation": {
                "profile_compatible": report["profile_compatible"],
                "timebase": report["timebase"],
                "ok_for_dataset": report["ok_for_dataset"],
            },
        }
        request = {"source_id": source_id, "mapping": effective_mapping}
        acceptance = self.tasks.create(
            task_type="dataset.import",
            snapshot=snapshot,
            request=request,
            idempotency_key=idempotency_key,
            recovery_policy="retry_if_idempotent",
        )
        from .dataset import utc_now
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                """INSERT INTO import_jobs
                   (job_id, source_id, status, mapping_json, report_json, dataset_id, task_id, created_at)
                   VALUES (?, ?, ?, ?, ?, NULL, ?, ?)""",
                (str(uuid4()), source_id, "queued", json.dumps(effective_mapping), json.dumps(report),
                 acceptance["task_id"], utc_now()),
            )
        return acceptance

    def execute_import(self, snapshot: dict) -> dict:
        """Worker entry: materialize Dataset or retain ImportAsset report."""
        source_id = snapshot["source_id"]
        mapping = snapshot["mapping"]
        source = self._source(source_id)
        path = self._contained(source["relative_path"])
        probe = self._probe_json(source_id) or probe_file(path, filename=source["filename"])
        rows = read_table(path, probe, mapping)
        normalized = build_channel_samples(rows, mapping)
        report = {
            "content_sha256": source["content_sha256"],
            "adapter_name": snapshot["adapter_name"],
            "adapter_version": snapshot["adapter_version"],
            "mapping_snapshot": mapping,
            "timebase": normalized["timebase"],
            "sample_count": len(normalized["times_ns"]),
            "quality_counts": {
                name: _count_qualities(series["qualities"])
                for name, series in normalized["channels"].items()
            },
        }
        if not normalized["ok"]:
            asset_dir = self.imports_root / source_id / "asset"
            ensure_directory(asset_dir)
            report_path = asset_dir / "import_report.json"
            report.update({
                "status": "profile_incompatible",
                "analysis_not_ready": True,
                "dataset_id": None,
            })
            report_path.write_text(json.dumps(report, indent=2, sort_keys=True), encoding="utf-8")
            return {
                "status": "asset_only",
                "dataset_id": None,
                "report": report,
                "report_path": str(report_path.relative_to(self.workspace)),
            }

        channels = channel_defs_from_mapping(mapping)
        # Preserve channel_id order matching mapping
        names = [item["name"] for item in mapping["channels"]]
        channel_lookup = {channel["name"]: channel for channel in channels}
        ordered = [channel_lookup[name] for name in names]
        period_ns = normalized["timebase"]["period_ns"]
        source_meta = {
            "type": "import",
            "source_id": source_id,
            "source_version": f"{snapshot['adapter_name']}/{snapshot['adapter_version']}",
            "provenance": {
                "content_sha256": source["content_sha256"],
                "adapter_name": snapshot["adapter_name"],
                "adapter_version": snapshot["adapter_version"],
                "mapping_snapshot": mapping,
                "original_filename": source["filename"],
            },
        }
        writer = self.store.begin_import(
            project_id=self.project_id,
            channels=ordered,
            period_ns=period_ns,
            source=source_meta,
            t0_ns=normalized.get("t0_ns", 0),
            clock_domain=normalized.get("clock_domain", "import_relative"),
        )
        batch = []
        for sample_index in range(len(normalized["times_ns"])):
            row = []
            for name in names:
                series = normalized["channels"][name]
                row.append((series["values"][sample_index], series["qualities"][sample_index]))
            batch.append(row)
            if len(batch) >= _CHUNK:
                writer.append_rows(batch)
                batch = []
        if batch:
            writer.append_rows(batch)
        result = writer.finish()
        report.update({
            "status": "complete",
            "dataset_id": result["dataset_id"],
            "manifest_hash": result["manifest_hash"],
        })
        return {"status": "complete", "dataset_id": result["dataset_id"],
                "manifest_hash": result["manifest_hash"], "report": report}

    def mapping_for_sidecar(self, sidecar: dict) -> dict:
        return mapping_from_sidecar(sidecar)

    def _source(self, source_id: str) -> dict:
        with closing(sqlite3.connect(self.database)) as connection:
            row = connection.execute(
                """SELECT source_id, filename, relative_path, content_sha256, size_bytes, probe_json
                   FROM import_sources WHERE source_id=?""",
                (source_id,),
            ).fetchone()
        if row is None:
            raise AppError(404, "IMPORT_SOURCE_NOT_FOUND", "not_found", "Import source unavailable")
        return {
            "source_id": row[0], "filename": row[1], "relative_path": row[2],
            "content_sha256": row[3], "size_bytes": row[4], "probe_json": row[5],
        }

    def _probe_json(self, source_id: str):
        source = self._source(source_id)
        if not source["probe_json"]:
            return None
        return json.loads(source["probe_json"])

    def _contained(self, relative: str) -> Path:
        root = self.imports_root.resolve()
        target = (self.imports_root / relative).resolve()
        if root != target and root not in target.parents:
            raise AppError(422, "IMPORT_PATH_REJECTED", "authorization", "Path escapes imports root")
        return target


_TIME_NAME_EXACT = {"t", "time", "timestamp", "times", "sec", "seconds", "时间", "时间戳", "时刻"}
_TIME_NAME_PARTS = ("time", "timestamp", "时间", "时间戳", "时刻")
_INDEX_NAME_EXACT = {"n", "idx", "index", "sample", "samples", "序号", "索引", "行号"}


def _column_token(name: str) -> str:
    base = str(name).strip().lower().split("(", 1)[0].strip()
    return "".join(ch for ch in base if ch.isalnum() or "\u4e00" <= ch <= "\u9fff")


def _looks_like_time_column(name: str) -> bool:
    token = _column_token(name)
    if not token:
        return False
    if token in _TIME_NAME_EXACT:
        return True
    return any(part in token for part in _TIME_NAME_PARTS)


def _looks_like_index_column(name: str) -> bool:
    return _column_token(name) in _INDEX_NAME_EXACT


def _is_time_column(item: dict) -> bool:
    raw = str(item.get("name") or "")
    parsed = str(item.get("channel_name") or raw)
    return _looks_like_time_column(raw) or _looks_like_time_column(parsed) or looks_like_time_name(raw) or looks_like_time_name(parsed)


def _default_mapping(probe: dict) -> dict:
    columns = probe.get("suggested_columns") or []
    if len(columns) < 2:
        raise AppError(422, "IMPORT_MAPPING_INVALID", "validation", "Need time and at least one channel")
    header_row = probe.get("header_row_suggestion")
    data_start = probe.get("data_start_suggestion")
    if data_start is None:
        data_start = (header_row + 1) if header_row is not None else 0
    time_column = 0
    time_unit = "s"
    for item in columns:
        if _is_time_column(item):
            time_column = int(item["index"])
            hinted = item.get("unit")
            if hinted in {"s", "ms", "us", "ns"}:
                time_unit = hinted
            break
    channels = []
    for item in columns:
        if int(item["index"]) == time_column or _looks_like_index_column(item.get("name", "")):
            continue
        if _looks_like_index_column(str(item.get("channel_name") or "")):
            continue
        unit = str(item.get("unit") or "1")
        name = str(item.get("channel_name") or item.get("name") or f"col_{item['index']}")
        channels.append({
            "column": item["index"],
            "name": name,
            "unit": unit,
            "source_unit": unit,
        })
    return {
        "header_row": header_row,
        "data_start_row": data_start,
        "orientation": "columns",
        "delimiter": probe.get("delimiter"),
        "sheet": probe.get("sheet_suggestion"),
        "time_column": time_column,
        "time_unit": time_unit,
        "time_mode": "relative",
        "channels": channels,
    }


def _mapping_for_grid(probe: dict, grid: list, mapping: dict) -> dict:
    from .import_layout import resolve_region
    resolved = resolve_region(grid, {**mapping, "header_row": None, "data_start_row": None})
    specs = column_specs(grid, resolved.get("header_row"))
    built = _default_mapping({
        **probe,
        "suggested_columns": specs,
        "header_row_suggestion": resolved.get("header_row"),
        "data_start_suggestion": resolved.get("data_start_row"),
    })
    built["orientation"] = mapping.get("orientation") or "columns"
    if mapping.get("delimiter"):
        built["delimiter"] = mapping["delimiter"]
    if mapping.get("sheet"):
        built["sheet"] = mapping["sheet"]
    return built


def _sampling_label(timebase: dict) -> str:
    if timebase.get("rebuilt_from"):
        return "non_uniform_marked"
    if timebase.get("kind") == "non_uniform":
        return "non_uniform"
    if timebase.get("source") == "declared_rate":
        return "declared_rate"
    if timebase.get("uniform"):
        return "uniform"
    return str(timebase.get("kind") or "invalid")


def _count_qualities(qualities: list[int]) -> dict:
    counts = {"VALID": 0, "MISSING": 0, "SATURATED": 0, "DECODE_ERROR": 0, "CLOCK_UNCERTAIN": 0}
    names = ("VALID", "MISSING", "SATURATED", "DECODE_ERROR", "CLOCK_UNCERTAIN")
    for quality in qualities:
        counts[names[quality]] += 1
    return counts
