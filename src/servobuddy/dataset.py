"""Dataset persistence and replay for the local Simulator slice."""

import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import rfc8785
from jsonschema import ValidationError

from .dataset_contract import (
    contained_file, decode_chunk, encode_chunk, manifest_hash, validate_complete,
)


def utc_now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _dataset_label(created_at, finalized_at=None):
    stamp = created_at or finalized_at
    if not stamp:
        return "未命名录制"
    try:
        moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return "未命名录制"
    try:
        from zoneinfo import ZoneInfo
        local = moment.astimezone(ZoneInfo("Asia/Shanghai"))
    except Exception:
        local = moment.astimezone()
    return local.strftime("%Y-%m-%d %H:%M:%S")


def sync_directory(path):
    if os.name == "posix":
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def ensure_directory(path: Path) -> Path:
    """Create a directory, using the Windows long-path prefix when needed."""
    target = Path(path)
    try:
        target.mkdir(parents=True, exist_ok=True)
        return target
    except FileNotFoundError:
        if os.name != "nt":
            raise
        # WinError 3 under deep Downloads/… trees: CreateDirectory is capped near
        # 248 chars unless the \\?\ extended path is used.
        extended = _windows_long_path(target)
        os.makedirs(extended, exist_ok=True)
        return target


def replace_path(source: Path, destination: Path) -> None:
    """Atomic-ish replace that works for directories on Windows."""
    ensure_directory(destination.parent)
    if os.name == "nt":
        os.replace(_windows_long_path(source), _windows_long_path(destination))
    else:
        os.replace(source, destination)


def _windows_long_path(path: Path) -> str:
    text = str(Path(path).resolve())
    if text.startswith("\\\\?\\"):
        return text
    if text.startswith("\\\\"):
        return "\\\\?\\UNC\\" + text[2:]
    return "\\\\?\\" + text


def write_synced(path, contents):
    ensure_directory(Path(path).parent)
    target = Path(path)
    open_path = _windows_long_path(target) if os.name == "nt" else target
    with open(open_path, "xb") as file:
        file.write(contents)
        file.flush()
        os.fsync(file.fileno())


def default_workspace_path() -> Path:
    """Prefer a short absolute workspace on Windows (Downloads zip trees are too deep)."""
    if os.name == "nt":
        local = os.environ.get("LOCALAPPDATA")
        root = Path(local) if local else Path.home() / "AppData" / "Local"
        return root / "ServoBuddy" / "workspace"
    return Path(".workspace") / "servobuddy"


class DatasetStore:
    def __init__(self, workspace):
        self.workspace = Path(workspace).resolve()
        ensure_directory(self.workspace)
        self.database = self.workspace / "datasets.sqlite"
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS datasets (
                    id TEXT PRIMARY KEY, status TEXT NOT NULL, diagnostic TEXT,
                    created_at TEXT, finalized_at TEXT, manifest_hash TEXT, total_bytes INTEGER
                )"""
            )
            columns = {row[1] for row in connection.execute("PRAGMA table_info(datasets)").fetchall()}
            if "created_at" not in columns:
                connection.execute("ALTER TABLE datasets ADD COLUMN created_at TEXT")

    def begin(self, stream):
        return DatasetWriter(self, stream)

    def begin_derived(self, *, project_id, channels, period_ns, source, t0_ns, clock_domain):
        return OfflineDatasetWriter(
            self, project_id=project_id, channels=channels, period_ns=period_ns,
            source=source, t0_ns=t0_ns, clock_domain=clock_domain,
        )

    def begin_import(self, *, project_id, channels, period_ns, source, t0_ns=0,
                     clock_domain="import_relative", experiment_run_id=None):
        return OfflineDatasetWriter(
            self,
            project_id=project_id,
            channels=channels,
            period_ns=period_ns,
            source=source,
            t0_ns=t0_ns,
            clock_domain=clock_domain,
            experiment_run_id=experiment_run_id,
        )

    def status(self, dataset_id):
        with closing(sqlite3.connect(self.database)) as connection:
            row = connection.execute("SELECT status FROM datasets WHERE id=?", (dataset_id,)).fetchone()
        return row[0] if row else None

    def fail(self, dataset_id, status, diagnostic):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                "UPDATE datasets SET status=?, diagnostic=? WHERE id=?",
                (status, diagnostic, dataset_id),
            )

    def recover(self):
        """Run once at startup, before starting any recording workers."""
        with closing(sqlite3.connect(self.database)) as connection:
            rows = connection.execute("SELECT id, status FROM datasets").fetchall()
        for dataset_id, status in rows:
            if status in {"pending", "recording", "finalizing"}:
                self.fail(dataset_id, "incomplete", "Recording interrupted")
            elif status == "complete":
                try:
                    self._open_complete(dataset_id)
                except ValueError:
                    pass

    def _open_complete(self, dataset_id):
        with closing(sqlite3.connect(self.database)) as connection:
            row = connection.execute(
                "SELECT status, manifest_hash FROM datasets WHERE id=?", (dataset_id,),
            ).fetchone()
        if row is None or row[0] != "complete":
            raise ValueError("Dataset is not complete")
        directory = self.workspace / dataset_id
        try:
            manifest = json.loads((directory / "manifest.json").read_bytes())
            validate_complete(manifest, directory)
            if (manifest["dataset_id"], manifest["manifest_hash"]["value"]) != (dataset_id, row[1]):
                raise ValueError("Dataset identity or committed hash mismatch")
        except (OSError, ValueError, ValidationError) as exc:
            self.fail(dataset_id, "corrupt", str(exc))
            raise ValueError("Dataset cannot be replayed") from exc
        return directory, manifest

    def list_datasets(self):
        with closing(sqlite3.connect(self.database)) as connection:
            rows = connection.execute(
                """SELECT id, status, created_at, finalized_at
                   FROM datasets WHERE status != 'discarded'
                   ORDER BY rowid DESC LIMIT 100"""
            ).fetchall()
        listed = []
        for dataset_id, status, created_at, finalized_at in rows:
            if not created_at and status == "complete":
                try:
                    manifest = json.loads((self.workspace / dataset_id / "manifest.json").read_bytes())
                    created_at = manifest.get("created_at")
                except (OSError, ValueError, TypeError, json.JSONDecodeError):
                    created_at = None
            listed.append({
                "dataset_id": dataset_id, "status": status,
                "created_at": created_at, "finalized_at": finalized_at,
                "label": _dataset_label(created_at, finalized_at),
                **(self._source_summary(dataset_id) if status == "complete" else {}),
            })
        return listed

    def discard(self, dataset_id):
        """Soft-delete a dataset so it disappears from workbench lists (PRD §4.5)."""
        with closing(sqlite3.connect(self.database)) as connection, connection:
            row = connection.execute(
                "SELECT status FROM datasets WHERE id=?", (dataset_id,),
            ).fetchone()
            if row is None:
                raise LookupError("Dataset unavailable")
            if row[0] == "discarded":
                return {"dataset_id": dataset_id, "status": "discarded"}
            connection.execute(
                "UPDATE datasets SET status='discarded', diagnostic=? WHERE id=?",
                ("Discarded by user", dataset_id),
            )
        return {"dataset_id": dataset_id, "status": "discarded"}

    def _source_summary(self, dataset_id):
        try:
            manifest = json.loads((self.workspace / dataset_id / "manifest.json").read_text("utf-8"))
            source = manifest["source"]
        except (OSError, ValueError, KeyError):
            return {}
        summary = {"source_type": source.get("type")}
        if source.get("type") == "derived":
            derivation = source.get("derivation") or {}
            summary["operation"] = derivation.get("operation")
            channels = manifest.get("channels") or []
            if channels:
                summary["channel_name"] = channels[0].get("name") or channels[0].get("channel_id")
            output_name = derivation.get("output_name")
            if isinstance(output_name, str) and output_name.strip():
                summary["channel_name"] = output_name.strip()
        elif source.get("type") == "import":
            summary["original_filename"] = source["provenance"].get("original_filename")
        return summary

    def replay(self, dataset_id):
        return self.open_replay(dataset_id).samples()

    def open_replay(self, dataset_id):
        directory, manifest = self._open_complete(dataset_id)
        return DatasetReplay(directory, manifest)


class DatasetReplay:
    def __init__(self, directory, manifest):
        self.directory = directory
        self.manifest = manifest
        self.first = manifest["chunks"][0]["first_sample_index"]
        self.end = self.first + manifest["integrity"]["total_sample_count"]

    def samples(self, first=None, count=None):
        first = self.first if first is None else first
        end = self.end if count is None else min(self.end, first + count)
        time_base = self.manifest["time_base"]
        for entry in self.manifest["chunks"]:
            start = entry["first_sample_index"]
            stop = start + entry["sample_count"]
            if stop <= first:
                continue
            if start >= end:
                break
            path = contained_file(self.directory, entry["relative_path"])
            with path.open("rb") as file:
                chunk = file.read(entry["byte_size"] + 1)
            _, actual_start, actual_count, width, crc, samples = decode_chunk(chunk)
            if (actual_start, actual_count, crc, len(chunk)) != (
                start, entry["sample_count"], entry["payload_crc32"], entry["byte_size"],
            ):
                raise ValueError("Replay chunk no longer matches its Manifest")
            for index in range(max(first, start), min(end, stop)):
                offset = (index - start) * width
                yield (
                    index, time_base["t0_ns"] + index * time_base["period_ns"],
                    tuple(samples[offset:offset + width]),
                )


class DatasetWriter:
    def __init__(self, store, stream):
        self.store = store
        self.dataset_id = str(uuid4())
        self.staging = store.workspace / (self.dataset_id + ".pending")
        self.destination = store.workspace / self.dataset_id
        self.first_index = self.next_index = stream.next_index
        self.chunks = []
        created_at = utc_now()
        with closing(sqlite3.connect(store.database)) as connection, connection:
            connection.execute(
                "INSERT INTO datasets (id, status, created_at) VALUES (?, 'pending', ?)",
                (self.dataset_id, created_at),
            )
        ensure_directory(self.staging / "chunks")
        self.manifest = {
            "schema_version": "1.0", "profile_id": "simulator.uniform.float32.v0",
            "format_version": 0, "dataset_id": self.dataset_id, "project_id": stream.project_id,
            "experiment_run_id": stream.id,
            "source": {"type": "simulator", "source_id": stream.source.id,
                       "source_version": stream.source.version},
            "created_at": created_at,
            "time_base": {"kind": "monotonic", "unit": "ns", "t0_ns": stream.t0_ns,
                          "period_ns": stream.period_ns, "clock_domain": stream.source.clock_domain},
            "sampling": {"rate_hz": 1_000_000_000 / stream.period_ns},
            "channels": [
                {"channel_id": channel_id, "name": name, "unit": unit, "dtype": "float32",
                 "layout_index": index, "sample_count": 0, "missing_count": 0,
                 "saturated_count": 0, "decode_error_count": 0, "clock_uncertain_count": 0}
                for index, (channel_id, name, unit) in enumerate(stream.source.channels)
            ],
            "storage": {"container": "binary-chunked", "container_layout": "multi_file",
                        "byte_order": "little-endian", "chunk_header_bytes": 48,
                        "chunk_payload_layout": "sample-major:value-f32-quality-u8"},
            "chunks": self.chunks,
        }
        store.fail(self.dataset_id, "recording", None)

    def append(self, batch):
        if batch.first != self.next_index:
            raise ValueError("Noncontiguous recording")
        rows = tuple(
            tuple((0.0 if quality in (1, 3) else value, quality) for value, quality in row)
            for row in batch.rows
        )
        index = len(self.chunks)
        chunk = encode_chunk(index, batch.first, rows)
        relative = f"chunks/{index:08d}.bin"
        write_synced(self.staging / relative, chunk)
        quality_fields = ("missing_count", "saturated_count", "decode_error_count", "clock_uncertain_count")
        for row in rows:
            for channel, (_, quality) in zip(self.manifest["channels"], row, strict=True):
                channel["sample_count"] += 1
                if quality:
                    channel[quality_fields[quality - 1]] += 1
        self.chunks.append({
            "chunk_index": index, "relative_path": relative, "byte_size": len(chunk),
            "first_sample_index": batch.first, "sample_count": len(rows),
            "payload_crc32": decode_chunk(chunk)[4],
        })
        self.next_index += len(rows)

    def finish(self, exclusive_end):
        if self.next_index != exclusive_end or self.first_index == exclusive_end:
            raise ValueError("Persisted samples do not cover recording bounds")
        manifest = self.manifest
        manifest["finalized_at"] = utc_now()
        manifest["integrity"] = {
            "status": "complete", "total_sample_count": self.next_index - self.first_index,
            "total_chunk_count": len(self.chunks), "dropped_sample_count": 0,
            "sequence_error_count": 0, "duplicate_sample_count": 0, "source_restart_count": 0,
            "integrity_events": [], "total_bytes": sum(chunk["byte_size"] for chunk in self.chunks),
        }
        manifest["manifest_hash"] = {"algorithm": "sha256"}
        manifest["manifest_hash"]["value"] = manifest_hash(manifest)
        self.store.fail(self.dataset_id, "finalizing", None)
        validate_complete(manifest, self.staging)
        write_synced(self.staging / "manifest.json", rfc8785.dumps(manifest))
        sync_directory(self.staging / "chunks")
        sync_directory(self.staging)
        if self.destination.exists():
            raise FileExistsError(self.destination)
        replace_path(self.staging, self.destination)
        sync_directory(self.destination.parent)
        with closing(sqlite3.connect(self.store.database)) as connection, connection:
            connection.execute(
                """UPDATE datasets SET status='complete', finalized_at=?, manifest_hash=?, total_bytes=?
                   WHERE id=? AND status='finalizing'""",
                (manifest["finalized_at"], manifest["manifest_hash"]["value"],
                 manifest["integrity"]["total_bytes"], self.dataset_id),
            )


class OfflineDatasetWriter:
    """Write a complete Dataset from imported (A0) or derived (A3) uniform float32 samples."""

    def __init__(
        self, store, *, project_id, channels, period_ns, source, t0_ns=0,
        clock_domain="import_relative", experiment_run_id=None,
    ):
        required = {"import": "provenance", "derived": "derivation"}.get(source.get("type"))
        if required is None or required not in source:
            raise ValueError("Offline writer requires source.type=import with provenance "
                             "or source.type=derived with derivation")
        if period_ns < 1:
            raise ValueError("period_ns must be >= 1")
        self.store = store
        self.dataset_id = str(uuid4())
        self.staging = store.workspace / (self.dataset_id + ".pending")
        self.destination = store.workspace / self.dataset_id
        self.first_index = self.next_index = 0
        self.chunks = []
        with closing(sqlite3.connect(store.database)) as connection, connection:
            connection.execute(
                "INSERT INTO datasets (id, status) VALUES (?, 'pending')", (self.dataset_id,),
            )
        ensure_directory(self.staging / "chunks")
        self.manifest = {
            "schema_version": "1.0", "profile_id": "simulator.uniform.float32.v0",
            "format_version": 0, "dataset_id": self.dataset_id, "project_id": project_id,
            "experiment_run_id": experiment_run_id or self.dataset_id,
            "source": source,
            "created_at": utc_now(),
            "time_base": {
                "kind": "monotonic", "unit": "ns", "t0_ns": int(t0_ns),
                "period_ns": int(period_ns), "clock_domain": clock_domain,
            },
            "sampling": {"rate_hz": 1_000_000_000 / period_ns},
            "channels": [
                {
                    "channel_id": channel["channel_id"], "name": channel["name"],
                    "unit": channel["unit"], "dtype": "float32",
                    "layout_index": index, "sample_count": 0, "missing_count": 0,
                    "saturated_count": 0, "decode_error_count": 0, "clock_uncertain_count": 0,
                }
                for index, channel in enumerate(channels)
            ],
            "storage": {
                "container": "binary-chunked", "container_layout": "multi_file",
                "byte_order": "little-endian", "chunk_header_bytes": 48,
                "chunk_payload_layout": "sample-major:value-f32-quality-u8",
            },
            "chunks": self.chunks,
        }
        store.fail(self.dataset_id, "recording", None)

    def append_rows(self, rows):
        """rows: sequence of sequences of (value, quality) in channel layout order."""
        if not rows:
            return
        batch_first = self.next_index
        normalized = tuple(
            tuple((0.0 if quality in (1, 3) else float(value), int(quality)) for value, quality in row)
            for row in rows
        )
        index = len(self.chunks)
        chunk = encode_chunk(index, batch_first, normalized)
        relative = f"chunks/{index:08d}.bin"
        write_synced(self.staging / relative, chunk)
        quality_fields = ("missing_count", "saturated_count", "decode_error_count", "clock_uncertain_count")
        for row in normalized:
            for channel, (_, quality) in zip(self.manifest["channels"], row, strict=True):
                channel["sample_count"] += 1
                if quality:
                    channel[quality_fields[quality - 1]] += 1
        self.chunks.append({
            "chunk_index": index, "relative_path": relative, "byte_size": len(chunk),
            "first_sample_index": batch_first, "sample_count": len(normalized),
            "payload_crc32": decode_chunk(chunk)[4],
        })
        self.next_index += len(normalized)

    def finish(self):
        if self.first_index == self.next_index:
            raise ValueError("Persisted samples do not cover recording bounds")
        exclusive_end = self.next_index
        manifest = self.manifest
        manifest["finalized_at"] = utc_now()
        manifest["integrity"] = {
            "status": "complete", "total_sample_count": exclusive_end - self.first_index,
            "total_chunk_count": len(self.chunks), "dropped_sample_count": 0,
            "sequence_error_count": 0, "duplicate_sample_count": 0, "source_restart_count": 0,
            "integrity_events": [], "total_bytes": sum(chunk["byte_size"] for chunk in self.chunks),
        }
        manifest["manifest_hash"] = {"algorithm": "sha256"}
        manifest["manifest_hash"]["value"] = manifest_hash(manifest)
        self.store.fail(self.dataset_id, "finalizing", None)
        validate_complete(manifest, self.staging)
        write_synced(self.staging / "manifest.json", rfc8785.dumps(manifest))
        sync_directory(self.staging / "chunks")
        sync_directory(self.staging)
        if self.destination.exists():
            raise FileExistsError(self.destination)
        replace_path(self.staging, self.destination)
        sync_directory(self.destination.parent)
        with closing(sqlite3.connect(self.store.database)) as connection, connection:
            connection.execute(
                """UPDATE datasets SET status='complete', finalized_at=?, manifest_hash=?, total_bytes=?
                   WHERE id=? AND status='finalizing'""",
                (manifest["finalized_at"], manifest["manifest_hash"]["value"],
                 manifest["integrity"]["total_bytes"], self.dataset_id),
            )
        return {
            "dataset_id": self.dataset_id,
            "manifest_hash": manifest["manifest_hash"]["value"],
            "total_sample_count": manifest["integrity"]["total_sample_count"],
        }
