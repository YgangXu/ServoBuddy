"""Task Engine: DB-backed queue, Attempt/Lease fencing, cancel and Outbox."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from . import outbox
from .dataset import utc_now
from .errors import AppError

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_KEY = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")
WORKER_TYPES = frozenset({
    "analysis.statistics", "analysis.fft", "analysis.stft", "analysis.compare", "analysis.v15",
    "analysis.correlation", "analysis.transient", "analysis.transform", "analysis.workflow", "analysis.response", "analysis.scatter",
    "artifact.create_report", "dataset.import", "dataset.export",
})
LEASE_TTL_SECONDS = 15
MAX_ATTEMPTS = 3


class TaskEngine:
    def __init__(self, database: Path, project_id: str):
        if not _UUID.fullmatch(project_id):
            raise ValueError("Project ID must be a UUID")
        self.database = Path(database)
        self.project_id = project_id
        self._prepare()

    def create(
        self,
        *,
        task_type: str,
        snapshot: dict,
        request: dict,
        idempotency_key: str,
        analysis_run_id: str | None = None,
        recovery_policy: str = "retry_if_idempotent",
    ) -> dict:
        if task_type not in WORKER_TYPES:
            raise AppError(422, "TASK_TYPE_UNKNOWN", "validation", "Worker type is not registered")
        if not isinstance(idempotency_key, str) or not _KEY.fullmatch(idempotency_key):
            raise AppError(422, "REQUEST_REJECTED", "validation", "Idempotency-Key is required")
        canonical = json.dumps(request, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        request_hash = _sha256(canonical.encode())
        with self._db() as connection:
            prior = connection.execute(
                """SELECT request_hash, acceptance FROM idempotency
                   WHERE project_id=? AND operation=? AND idempotency_key=?""",
                (self.project_id, task_type, idempotency_key),
            ).fetchone()
            if prior:
                if prior["request_hash"] != request_hash:
                    raise AppError(409, "IDEMPOTENCY_KEY_REUSED", "conflict",
                                   "Idempotency key was reused with a different request")
                return json.loads(prior["acceptance"])
        task_id = str(uuid4())
        analysis_run_id = analysis_run_id or str(uuid4())
        correlation_id = str(uuid4())
        snapshot_hash = _sha256(json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode())
        acceptance = {
            "analysis_run_id": analysis_run_id, "correlation_id": correlation_id,
            "status": "queued", "task_id": task_id, "task_type": task_type,
        }
        now = utc_now()
        with self._db() as connection, connection:
            connection.execute(
                """INSERT INTO tasks (
                       task_id, analysis_run_id, project_id, task_type, status, snapshot,
                       snapshot_hash, request_json, idempotency_key, correlation_id,
                       attempt, max_attempts, recovery_policy, cancel_requested,
                       created_at, started_at, finished_at, error_code, error_message, artifact_id
                   ) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, NULL, NULL, NULL, NULL, NULL)""",
                (task_id, analysis_run_id, self.project_id, task_type, json.dumps(snapshot),
                 snapshot_hash, canonical, idempotency_key, correlation_id, MAX_ATTEMPTS,
                 recovery_policy, now),
            )
            connection.execute(
                """INSERT INTO idempotency (project_id, operation, idempotency_key, request_hash, acceptance)
                   VALUES (?, ?, ?, ?, ?)""",
                (self.project_id, task_type, idempotency_key, request_hash,
                 json.dumps(acceptance, sort_keys=True)),
            )
        return acceptance

    def get_task(self, task_id: str) -> dict:
        row = self._task(task_id)
        if row is None:
            raise LookupError("Task unavailable")
        return self._task_dto(row)

    def list_tasks(
        self,
        *,
        task_types: tuple[str, ...] | None = None,
        limit: int = 50,
        before_created_at: str | None = None,
        before_task_id: str | None = None,
    ) -> list:
        clauses = ["project_id=?"]
        args: list = [self.project_id]
        if task_types:
            placeholders = ",".join("?" * len(task_types))
            clauses.append(f"task_type IN ({placeholders})")
            args.extend(task_types)
        if before_created_at is not None and before_task_id is not None:
            clauses.append("(created_at < ? OR (created_at = ? AND task_id < ?))")
            args.extend([before_created_at, before_created_at, before_task_id])
        args.append(limit)
        query = (
            f"SELECT * FROM tasks WHERE {' AND '.join(clauses)} "
            "ORDER BY created_at DESC, task_id DESC LIMIT ?"
        )
        with self._db() as connection:
            rows = connection.execute(query, args).fetchall()
            copied = [dict(row) for row in rows]
        return [self._task_dto(row) for row in copied]

    def cancel(self, task_id: str) -> dict:
        with self._db() as connection, connection:
            row = connection.execute(
                "SELECT * FROM tasks WHERE task_id=? AND project_id=?",
                (task_id, self.project_id),
            ).fetchone()
            if row is None:
                raise LookupError("Task unavailable")
            status = row["status"]
            if status in ("succeeded", "failed", "cancelled"):
                return self._task_dto(dict(row))
            if status == "queued":
                connection.execute(
                    """UPDATE tasks SET status='cancelled', cancel_requested=1, finished_at=?
                       WHERE task_id=? AND status='queued'""",
                    (utc_now(), task_id),
                )
            else:
                connection.execute(
                    """UPDATE tasks SET status='cancelling', cancel_requested=1
                       WHERE task_id=? AND status IN ('running', 'retry_wait')""",
                    (task_id,),
                )
        return self.get_task(task_id)

    def claim(self, worker_id: str) -> dict | None:
        self.recover_expired()
        lease_token = secrets.token_urlsafe(32)
        lease_hash = _sha256(lease_token.encode())
        now = datetime.now(timezone.utc)
        expires = (now + timedelta(seconds=LEASE_TTL_SECONDS)).isoformat().replace("+00:00", "Z")
        with self._db() as connection, connection:
            row = connection.execute(
                """SELECT * FROM tasks
                   WHERE project_id=? AND status='queued'
                   ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
                            created_at ASC, task_id ASC
                   LIMIT 1""",
                (self.project_id,),
            ).fetchone()
            if row is None:
                return None
            task_id = row["task_id"]
            attempt_number = row["attempt"] + 1
            if attempt_number > row["max_attempts"]:
                connection.execute(
                    """UPDATE tasks SET status='failed', finished_at=?, error_code='TASK_RETRY_EXHAUSTED',
                       error_message='Maximum attempts reached' WHERE task_id=? AND status='queued'""",
                    (utc_now(), task_id),
                )
                return None
            attempt_id = str(uuid4())
            updated = connection.execute(
                """UPDATE tasks SET status='running', attempt=?, started_at=COALESCE(started_at, ?),
                   lease_token_hash=?, lease_worker_id=?, lease_expires_at=?, cancel_requested=0
                   WHERE task_id=? AND status='queued'""",
                (attempt_number, utc_now(), lease_hash, worker_id, expires, task_id),
            )
            if updated.rowcount != 1:
                return None
            connection.execute(
                """INSERT INTO attempts (
                       attempt_id, task_id, attempt_number, worker_id, status,
                       lease_token_hash, acquired_at, heartbeat_at, expires_at, started_at
                   ) VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?, ?)""",
                (attempt_id, task_id, attempt_number, worker_id, lease_hash,
                 utc_now(), utc_now(), expires, utc_now()),
            )
            claimed = dict(connection.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone())
            outbox.append(
                connection,
                event_type="task.started",
                producer="task-engine",
                project_id=self.project_id,
                aggregate_type="task",
                aggregate_id=task_id,
                payload={"task_id": task_id, "task_type": claimed["task_type"],
                         "attempt": attempt_number},
                correlation_id=claimed["correlation_id"],
            )
        return {
            "task": self._task_dto(claimed),
            "attempt_id": attempt_id,
            "attempt_number": attempt_number,
            "lease_token": lease_token,
            "request": json.loads(claimed["request_json"]),
            "snapshot": json.loads(claimed["snapshot"]),
        }

    def heartbeat(self, task_id: str, attempt_number: int, lease_token: str) -> None:
        lease_hash = _sha256(lease_token.encode())
        expires = (datetime.now(timezone.utc) + timedelta(seconds=LEASE_TTL_SECONDS)).isoformat().replace("+00:00", "Z")
        with self._db() as connection, connection:
            updated = connection.execute(
                """UPDATE tasks SET lease_expires_at=?
                   WHERE task_id=? AND project_id=? AND status IN ('running', 'cancelling')
                     AND attempt=? AND lease_token_hash=?""",
                (expires, task_id, self.project_id, attempt_number, lease_hash),
            )
            if updated.rowcount != 1:
                raise AppError(409, "LEASE_REJECTED", "conflict", "Lease token or attempt is not current")
            connection.execute(
                """UPDATE attempts SET heartbeat_at=?, expires_at=?
                   WHERE task_id=? AND attempt_number=? AND lease_token_hash=? AND status='running'""",
                (utc_now(), expires, task_id, attempt_number, lease_hash),
            )

    def complete(
        self,
        task_id: str,
        attempt_number: int,
        lease_token: str,
        *,
        artifact_id: str | None,
        result_refs: list | None = None,
    ) -> dict:
        lease_hash = _sha256(lease_token.encode())
        with self._db() as connection, connection:
            row = connection.execute(
                "SELECT * FROM tasks WHERE task_id=? AND project_id=?",
                (task_id, self.project_id),
            ).fetchone()
            if row is None:
                raise LookupError("Task unavailable")
            updated = connection.execute(
                """UPDATE tasks SET status='succeeded', finished_at=?, artifact_id=?,
                   lease_token_hash=NULL, lease_worker_id=NULL, lease_expires_at=NULL,
                   error_code=NULL, error_message=NULL
                   WHERE task_id=? AND status IN ('running', 'cancelling')
                     AND attempt=? AND lease_token_hash=?""",
                (utc_now(), artifact_id, task_id, attempt_number, lease_hash),
            )
            if updated.rowcount != 1:
                raise AppError(409, "LEASE_REJECTED", "conflict",
                               "Late or mismatched lease cannot complete the Task")
            connection.execute(
                """UPDATE attempts SET status='succeeded', finished_at=?, result_ref=?
                   WHERE task_id=? AND attempt_number=? AND lease_token_hash=?""",
                (utc_now(), artifact_id, task_id, attempt_number, lease_hash),
            )
            outbox.append(
                connection,
                event_type="task.succeeded",
                producer="task-engine",
                project_id=self.project_id,
                aggregate_type="task",
                aggregate_id=task_id,
                payload={"task_id": task_id, "task_type": row["task_type"],
                         "artifact_id": artifact_id, "result_refs": result_refs or []},
                correlation_id=row["correlation_id"],
            )
        return self.get_task(task_id)

    def fail(
        self,
        task_id: str,
        attempt_number: int,
        lease_token: str,
        *,
        code: str,
        message: str,
        retryable: bool = False,
    ) -> dict:
        lease_hash = _sha256(lease_token.encode())
        with self._db() as connection, connection:
            row = connection.execute(
                "SELECT * FROM tasks WHERE task_id=? AND project_id=?",
                (task_id, self.project_id),
            ).fetchone()
            if row is None:
                raise LookupError("Task unavailable")
            if row["status"] == "cancelling":
                connection.execute(
                    """UPDATE tasks SET status='cancelled', finished_at=?, lease_token_hash=NULL,
                       lease_worker_id=NULL, lease_expires_at=NULL, error_code=?, error_message=?
                       WHERE task_id=? AND status='cancelling' AND attempt=? AND lease_token_hash=?""",
                    (utc_now(), code, message, task_id, attempt_number, lease_hash),
                )
            elif (
                retryable
                and row["recovery_policy"] == "retry_if_idempotent"
                and row["attempt"] < row["max_attempts"]
            ):
                connection.execute(
                    """UPDATE tasks SET status='retry_wait', lease_token_hash=NULL,
                       lease_worker_id=NULL, lease_expires_at=NULL, error_code=?, error_message=?
                       WHERE task_id=? AND status='running' AND attempt=? AND lease_token_hash=?""",
                    (code, message, task_id, attempt_number, lease_hash),
                )
                connection.execute(
                    """UPDATE tasks SET status='queued' WHERE task_id=? AND status='retry_wait'""",
                    (task_id,),
                )
            else:
                updated = connection.execute(
                    """UPDATE tasks SET status='failed', finished_at=?, error_code=?, error_message=?,
                       lease_token_hash=NULL, lease_worker_id=NULL, lease_expires_at=NULL
                       WHERE task_id=? AND status IN ('running', 'cancelling')
                         AND attempt=? AND lease_token_hash=?""",
                    (utc_now(), code, message, task_id, attempt_number, lease_hash),
                )
                if updated.rowcount != 1:
                    raise AppError(409, "LEASE_REJECTED", "conflict",
                                   "Late or mismatched lease cannot fail the Task")
                outbox.append(
                    connection,
                    event_type="task.failed",
                    producer="task-engine",
                    project_id=self.project_id,
                    aggregate_type="task",
                    aggregate_id=task_id,
                    payload={"task_id": task_id, "task_type": row["task_type"],
                             "error": {"code": code, "category": "internal", "message": message}},
                    correlation_id=row["correlation_id"],
                )
            connection.execute(
                """UPDATE attempts SET status='failed', finished_at=?, error=?
                   WHERE task_id=? AND attempt_number=? AND lease_token_hash=?""",
                (utc_now(), json.dumps({"code": code, "message": message}),
                 task_id, attempt_number, lease_hash),
            )
        return self.get_task(task_id)

    def recover_expired(self) -> int:
        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        recovered = 0
        with self._db() as connection, connection:
            rows = connection.execute(
                """SELECT * FROM tasks
                   WHERE project_id=? AND status IN ('running', 'cancelling')
                     AND lease_expires_at IS NOT NULL AND lease_expires_at < ?""",
                (self.project_id, now),
            ).fetchall()
            for row in rows:
                recovered += self._recover_one(connection, dict(row), reason="lease_expired")
        return recovered

    def recover_startup(self, artifact_lookup) -> int:
        recovered = 0
        with self._db() as connection, connection:
            rows = connection.execute(
                """SELECT * FROM tasks WHERE project_id=? AND status IN ('running', 'cancelling')""",
                (self.project_id,),
            ).fetchall()
            for row in [dict(item) for item in rows]:
                artifact = artifact_lookup(row["task_id"], connection)
                if artifact is not None:
                    connection.execute(
                        """UPDATE tasks SET status='succeeded', finished_at=?, artifact_id=?,
                           lease_token_hash=NULL, lease_worker_id=NULL, lease_expires_at=NULL
                           WHERE task_id=? AND status IN ('running', 'cancelling')""",
                        (utc_now(), artifact["artifact_id"], row["task_id"]),
                    )
                    outbox.append(
                        connection,
                        event_type="task.succeeded",
                        producer="task-engine",
                        project_id=self.project_id,
                        aggregate_type="task",
                        aggregate_id=row["task_id"],
                        payload={"task_id": row["task_id"], "task_type": row["task_type"],
                                 "artifact_id": artifact["artifact_id"], "result_refs": []},
                        correlation_id=row["correlation_id"],
                    )
                    recovered += 1
                else:
                    recovered += self._recover_one(connection, row, reason="process_restart")
        return recovered

    def pending_outbox(self, limit: int = 50) -> list:
        with self._db() as connection:
            return outbox.pending(connection, limit=limit)

    def mark_delivered(self, event_id: str) -> None:
        with self._db() as connection, connection:
            outbox.mark_delivered(connection, event_id)

    def read_events(self, *, after_seq: int = 0, limit: int = 50) -> list:
        with self._db() as connection:
            return outbox.read_after(
                connection, project_id=self.project_id, after_seq=after_seq, limit=limit,
            )

    def oldest_event_seq(self) -> int | None:
        with self._db() as connection:
            return outbox.oldest_seq(connection, project_id=self.project_id)

    def connection(self):
        return self._db()

    def _recover_one(self, connection, row, *, reason: str) -> int:
        task_id = row["task_id"]
        if row["cancel_requested"] or row["status"] == "cancelling":
            connection.execute(
                """UPDATE tasks SET status='cancelled', finished_at=?, lease_token_hash=NULL,
                   lease_worker_id=NULL, lease_expires_at=NULL, error_code='TASK_CANCELLED',
                   error_message=? WHERE task_id=? AND status IN ('running', 'cancelling')""",
                (utc_now(), reason, task_id),
            )
            return 1
        if (
            row["recovery_policy"] == "retry_if_idempotent"
            and row["attempt"] < row["max_attempts"]
            and row["task_type"].startswith("analysis.")
        ):
            connection.execute(
                """UPDATE tasks SET status='queued', lease_token_hash=NULL,
                   lease_worker_id=NULL, lease_expires_at=NULL, error_code='TASK_LEASE_EXPIRED',
                   error_message=? WHERE task_id=? AND status IN ('running', 'cancelling')""",
                (reason, task_id),
            )
            connection.execute(
                """UPDATE attempts SET status='failed', finished_at=?, recovery_reason=?, error=?
                   WHERE task_id=? AND attempt_number=? AND status='running'""",
                (utc_now(), reason, json.dumps({"code": "TASK_LEASE_EXPIRED", "message": reason}),
                 task_id, row["attempt"]),
            )
            return 1
        connection.execute(
            """UPDATE tasks SET status='failed', finished_at=?, error_code='TASK_INTERRUPTED',
               error_message=?, lease_token_hash=NULL, lease_worker_id=NULL, lease_expires_at=NULL
               WHERE task_id=? AND status IN ('running', 'cancelling')""",
            (utc_now(), reason, task_id),
        )
        outbox.append(
            connection,
            event_type="task.failed",
            producer="task-engine",
            project_id=self.project_id,
            aggregate_type="task",
            aggregate_id=task_id,
            payload={"task_id": task_id, "task_type": row["task_type"],
                     "error": {"code": "TASK_INTERRUPTED", "category": "internal", "message": reason}},
            correlation_id=row["correlation_id"],
        )
        return 1

    def _task(self, task_id: str):
        with self._db() as connection:
            found = connection.execute(
                "SELECT * FROM tasks WHERE task_id=? AND project_id=?",
                (task_id, self.project_id),
            ).fetchone()
            return dict(found) if found else None

    def _task_dto(self, row) -> dict:
        error = None
        if row["error_code"]:
            error = {
                "code": row["error_code"], "message": row["error_message"],
                "category": "internal", "correlation_id": row["correlation_id"],
            }
        refs = []
        if row["artifact_id"]:
            refs.append({"type": "artifact", "id": row["artifact_id"], "version": 1, "content_hash": None})
        lease = None
        if row["lease_worker_id"]:
            lease = {"worker_id": row["lease_worker_id"], "expires_at": row["lease_expires_at"]}
        cancellable = row["status"] in ("queued", "running", "retry_wait", "cancelling")
        return {
            "analysis_run_id": row["analysis_run_id"],
            "artifact_id": row["artifact_id"],
            "attempt": row["attempt"],
            "cancel_requested": bool(row["cancel_requested"]),
            "cancellation_policy": "cooperative",
            "correlation_id": row["correlation_id"],
            "created_at": row["created_at"],
            "error": error,
            "finished_at": row["finished_at"],
            "input_refs": _input_refs(json.loads(row["snapshot"])),
            "input_snapshot_hash": row["snapshot_hash"],
            "lease": lease,
            "max_attempts": row["max_attempts"],
            "priority": row["priority"] if "priority" in row.keys() else "normal",
            "progress": None,
            "project_id": row["project_id"],
            "recovery_policy": row["recovery_policy"],
            "result_refs": refs,
            "schema_version": "1.0",
            "started_at": row["started_at"],
            "status": row["status"],
            "supports_cancel": cancellable and not bool(row["cancel_requested"]),
            "task_id": row["task_id"],
            "task_type": row["task_type"],
        }

    def _prepare(self):
        with self._db() as connection, connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS tasks (
                       task_id TEXT PRIMARY KEY, analysis_run_id TEXT NOT NULL UNIQUE,
                       project_id TEXT NOT NULL, task_type TEXT NOT NULL, status TEXT NOT NULL,
                       priority TEXT NOT NULL DEFAULT 'normal',
                       snapshot TEXT NOT NULL, snapshot_hash TEXT NOT NULL, request_json TEXT NOT NULL,
                       idempotency_key TEXT NOT NULL, correlation_id TEXT NOT NULL,
                       attempt INTEGER NOT NULL, max_attempts INTEGER NOT NULL,
                       recovery_policy TEXT NOT NULL, cancel_requested INTEGER NOT NULL DEFAULT 0,
                       lease_token_hash TEXT, lease_worker_id TEXT, lease_expires_at TEXT,
                       artifact_id TEXT, error_code TEXT, error_message TEXT,
                       created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS attempts (
                       attempt_id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
                       attempt_number INTEGER NOT NULL, worker_id TEXT NOT NULL, status TEXT NOT NULL,
                       lease_token_hash TEXT, acquired_at TEXT, heartbeat_at TEXT, expires_at TEXT,
                       started_at TEXT, finished_at TEXT, result_ref TEXT, error TEXT,
                       recovery_reason TEXT, UNIQUE(task_id, attempt_number)
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS idempotency (
                       project_id TEXT NOT NULL, operation TEXT NOT NULL DEFAULT '',
                       idempotency_key TEXT NOT NULL,
                       request_hash TEXT NOT NULL, acceptance TEXT NOT NULL,
                       PRIMARY KEY (project_id, operation, idempotency_key)
                   )"""
            )
            idem_columns = {row[1] for row in connection.execute("PRAGMA table_info(idempotency)").fetchall()}
            if "operation" not in idem_columns:
                connection.execute(
                    """CREATE TABLE idempotency_v2 (
                           project_id TEXT NOT NULL, operation TEXT NOT NULL,
                           idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL,
                           acceptance TEXT NOT NULL,
                           PRIMARY KEY (project_id, operation, idempotency_key)
                       )"""
                )
                connection.execute(
                    """INSERT INTO idempotency_v2 (project_id, operation, idempotency_key, request_hash, acceptance)
                       SELECT project_id, '', idempotency_key, request_hash, acceptance FROM idempotency"""
                )
                connection.execute("DROP TABLE idempotency")
                connection.execute("ALTER TABLE idempotency_v2 RENAME TO idempotency")
            outbox.ensure_schema(connection)
            # Migrate older analysis_job schema if present without new columns.
            columns = {row[1] for row in connection.execute("PRAGMA table_info(tasks)").fetchall()}
            if "priority" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'")
            if "attempt" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN attempt INTEGER NOT NULL DEFAULT 0")
            if "max_attempts" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3")
            if "recovery_policy" not in columns:
                connection.execute(
                    "ALTER TABLE tasks ADD COLUMN recovery_policy TEXT NOT NULL DEFAULT 'retry_if_idempotent'"
                )
            if "cancel_requested" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0")
            if "lease_token_hash" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN lease_token_hash TEXT")
            if "lease_worker_id" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN lease_worker_id TEXT")
            if "lease_expires_at" not in columns:
                connection.execute("ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT")

    def _db(self):
        connection = sqlite3.connect(self.database, timeout=5)
        connection.row_factory = sqlite3.Row
        return closing(connection)


def _input_refs(snapshot: dict) -> list:
    sources = snapshot.get("sources") or []
    refs = []
    for source in sources:
        if "manifest_hash" in source:
            refs.append({
                "type": "dataset", "id": source["dataset_id"], "version": None,
                "content_hash": source["manifest_hash"],
            })
        elif source.get("type") == "artifact":
            refs.append({
                "type": "artifact", "id": source["id"], "version": source.get("version"),
                "content_hash": source.get("content_hash"),
            })
    if snapshot.get("analysis_artifact_id"):
        refs.append({
            "type": "artifact", "id": snapshot["analysis_artifact_id"],
            "version": 1, "content_hash": snapshot.get("analysis_content_hash"),
        })
    if snapshot.get("source_id") and snapshot.get("content_sha256"):
        refs.append({
            "type": "import_source", "id": snapshot["source_id"], "version": None,
            "content_hash": snapshot["content_sha256"],
        })
    if snapshot.get("dataset_id") and snapshot.get("format") == "csv_sidecar":
        # Export input: dataset identity is known; hash filled at execution time.
        refs.append({
            "type": "dataset", "id": snapshot["dataset_id"], "version": None,
            "content_hash": snapshot.get("manifest_hash"),
        })
    return refs


def _sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()
