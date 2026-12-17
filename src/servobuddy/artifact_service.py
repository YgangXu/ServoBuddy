"""Artifact Service: the only writer for derived Artifact files and metadata."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from . import outbox
from .dataset import ensure_directory, replace_path, sync_directory, utc_now, write_synced
from .errors import AppError

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
ARTIFACT_LIMIT = 100 * 1024 * 1024


class ArtifactService:
    def __init__(self, workspace: Path, project_id: str, database: Path):
        if not _UUID.fullmatch(project_id):
            raise ValueError("Project ID must be a UUID")
        self.workspace = Path(workspace).resolve()
        self.project_id = project_id
        self.database = Path(database)
        self.root = self.workspace / "projects" / project_id / "artifacts"
        ensure_directory(self.root / ".staging")
        self._prepare()

    def commit(
        self,
        *,
        content: bytes,
        artifact_type: str,
        title: str,
        media_type: str,
        source_refs: list,
        generator: dict,
        task_id: str,
        analysis_run_id: str | None = None,
        outbox_connection=None,
    ) -> dict:
        if len(content) > ARTIFACT_LIMIT:
            raise AppError(413, "ARTIFACT_SIZE_LIMIT_EXCEEDED", "resource_exhausted",
                           "Artifact exceeds the size limit")
        artifact_id = str(uuid4())
        storage_ref = f"projects/{self.project_id}/artifacts/{artifact_id}/content"
        digest = self._write_files(artifact_id, content, media_type, source_refs, generator)
        record = {
            "artifact_id": artifact_id, "project_id": self.project_id, "task_id": task_id,
            "analysis_run_id": analysis_run_id, "artifact_type": artifact_type, "title": title,
            "media_type": media_type, "storage_ref": storage_ref, "content_hash": digest,
            "byte_size": len(content), "lifecycle_status": "complete",
            "source_refs": source_refs, "generator": generator,
            "created_at": utc_now(), "completed_at": utc_now(),
        }
        if outbox_connection is not None:
            self._insert(outbox_connection, record, emit_outbox=True)
            return self.get(artifact_id, connection=outbox_connection)
        with self._db() as connection, connection:
            self._insert(connection, record, emit_outbox=True)
        return self.get(artifact_id)

    def get(self, artifact_id: str, connection=None) -> dict:
        row = self._row(artifact_id, connection)
        if row is None:
            raise LookupError("Artifact unavailable")
        return _dto(row)

    def read_content(self, artifact_id: str) -> tuple[bytes, str]:
        row = self._row(artifact_id)
        if row is None or row["lifecycle_status"] != "complete":
            raise LookupError("Completed Artifact unavailable")
        path = self._contained(row["storage_ref"])
        content = path.read_bytes()
        if len(content) != row["byte_size"] or _sha256(content) != row["content_hash"]:
            raise AppError(409, "ARTIFACT_HASH_MISMATCH", "integrity",
                           "Artifact content does not match its recorded hash")
        manifest = json.loads((path.parent / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("content_hash") != row["content_hash"] or manifest.get("byte_size") != row["byte_size"]:
            raise AppError(409, "ARTIFACT_HASH_MISMATCH", "integrity",
                           "Artifact manifest does not match its content")
        return content, row["media_type"]

    def find_complete_for_task(self, task_id: str, connection=None) -> dict | None:
        query = """SELECT * FROM artifacts
                   WHERE task_id=? AND project_id=? AND lifecycle_status='complete'"""
        if connection is not None:
            found = connection.execute(query, (task_id, self.project_id)).fetchone()
            return dict(found) if found else None
        with self._db() as owned:
            found = owned.execute(query, (task_id, self.project_id)).fetchone()
            return dict(found) if found else None

    def replace_blocked(self, artifact_id: str) -> None:
        final = self.root / artifact_id
        if final.exists():
            raise AppError(409, "ARTIFACT_IMMUTABLE", "conflict", "Completed Artifact cannot be replaced")

    def archive(self, artifact_id: str) -> dict:
        """Soft-archive an artifact so it is no longer treated as complete content."""
        with self._db() as connection, connection:
            row = self._row(artifact_id, connection)
            if row is None:
                raise LookupError("Artifact unavailable")
            if row["lifecycle_status"] == "archived":
                return _dto(row)
            connection.execute(
                """UPDATE artifacts SET lifecycle_status='archived'
                   WHERE artifact_id=? AND project_id=?""",
                (artifact_id, self.project_id),
            )
            row = self._row(artifact_id, connection)
        return _dto(row)

    def _write_files(self, artifact_id, content, media_type, source_refs, generator) -> str:
        final = self.root / artifact_id
        if final.exists():
            raise AppError(409, "ARTIFACT_IMMUTABLE", "conflict", "Completed Artifact cannot be replaced")
        # Keep staging names short: deep Windows workspaces under Downloads hit CreateDirectory caps.
        staging_root = ensure_directory(self.root / ".staging")
        staging = staging_root / f"{artifact_id[:8]}-{uuid4().hex[:8]}"
        ensure_directory(staging)
        write_synced(staging / "content", content)
        digest = _sha256(content)
        manifest = {
            "artifact_id": artifact_id, "byte_size": len(content), "completed_at": utc_now(),
            "content_hash": digest, "generator": generator, "media_type": media_type,
            "schema_version": "1.0", "source_refs": source_refs,
        }
        write_synced(staging / "manifest.json", json.dumps(manifest, sort_keys=True).encode())
        sync_directory(staging)
        replace_path(staging, final)
        sync_directory(final.parent)
        reread = (final / "content").read_bytes()
        if reread != content or _sha256(reread) != digest:
            raise AppError(409, "ARTIFACT_HASH_MISMATCH", "integrity",
                           "Artifact commit could not be verified")
        return digest

    def _insert(self, connection, record, *, emit_outbox):
        connection.execute(
            """INSERT INTO artifacts (
                   artifact_id, project_id, task_id, analysis_run_id, artifact_type, title,
                   media_type, storage_ref, content_hash, byte_size, lifecycle_status,
                   source_refs, generator, created_at, completed_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'complete', ?, ?, ?, ?)""",
            (record["artifact_id"], record["project_id"], record["task_id"], record["analysis_run_id"],
             record["artifact_type"], record["title"], record["media_type"], record["storage_ref"],
             record["content_hash"], record["byte_size"], json.dumps(record["source_refs"]),
             json.dumps(record["generator"]), record["created_at"], record["completed_at"]),
        )
        if emit_outbox:
            outbox.append(
                connection,
                event_type="artifact.created",
                producer="artifact-service",
                project_id=self.project_id,
                aggregate_type="artifact",
                aggregate_id=record["artifact_id"],
                payload={
                    "artifact_id": record["artifact_id"], "task_id": record["task_id"],
                    "content_hash": record["content_hash"], "artifact_type": record["artifact_type"],
                },
            )

    def _row(self, artifact_id, connection=None):
        if not _UUID.fullmatch(artifact_id or ""):
            return None
        query = "SELECT * FROM artifacts WHERE artifact_id=? AND project_id=?"
        args = (artifact_id, self.project_id)
        if connection is not None:
            found = connection.execute(query, args).fetchone()
            return dict(found) if found else None
        with self._db() as owned:
            found = owned.execute(query, args).fetchone()
            return dict(found) if found else None

    def _contained(self, storage_ref: str) -> Path:
        parts = storage_ref.split("/")
        expected = ["projects", self.project_id, "artifacts"]
        if parts[:3] != expected or len(parts) != 5 or not _UUID.fullmatch(parts[3]) or parts[4] != "content":
            raise AppError(422, "REQUEST_REJECTED", "validation", "Artifact storage reference rejected")
        path = self.workspace.joinpath(*parts)
        if path.is_symlink() or not path.resolve().is_relative_to(self.root.resolve()):
            raise AppError(422, "REQUEST_REJECTED", "validation", "Artifact storage reference rejected")
        return path

    def _prepare(self):
        with self._db() as connection, connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS artifacts (
                       artifact_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, task_id TEXT NOT NULL,
                       analysis_run_id TEXT, artifact_type TEXT NOT NULL, title TEXT NOT NULL,
                       media_type TEXT NOT NULL, storage_ref TEXT NOT NULL, content_hash TEXT NOT NULL,
                       byte_size INTEGER NOT NULL, lifecycle_status TEXT NOT NULL,
                       source_refs TEXT NOT NULL, generator TEXT NOT NULL,
                       created_at TEXT NOT NULL, completed_at TEXT
                   )"""
            )
            outbox.ensure_schema(connection)

    def _db(self):
        connection = sqlite3.connect(self.database, timeout=5)
        connection.row_factory = sqlite3.Row
        return closing(connection)


def _dto(row):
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


def _sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()
