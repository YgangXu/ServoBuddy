"""Transactional Outbox: append in writer transactions, cursor reads for SSE."""

from __future__ import annotations

import json
import threading
from uuid import uuid4

from .dataset import utc_now

EVENT_VERSION = "1.0"
RETENTION_MAX = 5000
_wake = threading.Condition()


def ensure_schema(connection) -> None:
    columns = {row[1] for row in connection.execute("PRAGMA table_info(outbox)").fetchall()}
    if not columns:
        connection.execute(
            """CREATE TABLE outbox (
                   seq INTEGER PRIMARY KEY AUTOINCREMENT,
                   event_id TEXT NOT NULL UNIQUE,
                   event_type TEXT NOT NULL,
                   event_version TEXT NOT NULL,
                   occurred_at TEXT NOT NULL,
                   producer TEXT NOT NULL,
                   project_id TEXT NOT NULL,
                   correlation_id TEXT,
                   causation_id TEXT,
                   aggregate_type TEXT NOT NULL,
                   aggregate_id TEXT NOT NULL,
                   payload TEXT NOT NULL,
                   created_at TEXT NOT NULL,
                   delivered_at TEXT
               )"""
        )
        connection.execute("CREATE INDEX IF NOT EXISTS outbox_project_seq ON outbox(project_id, seq)")
        return
    if "seq" not in columns:
        connection.execute(
            """CREATE TABLE outbox_v2 (
                   seq INTEGER PRIMARY KEY AUTOINCREMENT,
                   event_id TEXT NOT NULL UNIQUE,
                   event_type TEXT NOT NULL,
                   event_version TEXT NOT NULL,
                   occurred_at TEXT NOT NULL,
                   producer TEXT NOT NULL,
                   project_id TEXT NOT NULL,
                   correlation_id TEXT,
                   causation_id TEXT,
                   aggregate_type TEXT NOT NULL,
                   aggregate_id TEXT NOT NULL,
                   payload TEXT NOT NULL,
                   created_at TEXT NOT NULL,
                   delivered_at TEXT
               )"""
        )
        has_project = "project_id" in columns
        if has_project:
            connection.execute(
                """INSERT INTO outbox_v2 (
                       event_id, event_type, event_version, occurred_at, producer, project_id,
                       correlation_id, causation_id, aggregate_type, aggregate_id, payload,
                       created_at, delivered_at
                   )
                   SELECT event_id, event_type, COALESCE(event_version, '1.0'),
                          COALESCE(occurred_at, created_at), COALESCE(producer, 'unknown'),
                          project_id, correlation_id, causation_id, aggregate_type, aggregate_id,
                          payload, created_at, delivered_at
                   FROM outbox ORDER BY created_at ASC, event_id ASC"""
            )
        else:
            connection.execute(
                """INSERT INTO outbox_v2 (
                       event_id, event_type, event_version, occurred_at, producer, project_id,
                       correlation_id, causation_id, aggregate_type, aggregate_id, payload,
                       created_at, delivered_at
                   )
                   SELECT event_id, event_type, '1.0', created_at, 'unknown', '',
                          NULL, NULL, aggregate_type, aggregate_id, payload, created_at, delivered_at
                   FROM outbox ORDER BY created_at ASC, event_id ASC"""
            )
        connection.execute("DROP TABLE outbox")
        connection.execute("ALTER TABLE outbox_v2 RENAME TO outbox")
        connection.execute("CREATE INDEX IF NOT EXISTS outbox_project_seq ON outbox(project_id, seq)")
        return
    needed = {
        "event_version": "ALTER TABLE outbox ADD COLUMN event_version TEXT NOT NULL DEFAULT '1.0'",
        "occurred_at": "ALTER TABLE outbox ADD COLUMN occurred_at TEXT",
        "producer": "ALTER TABLE outbox ADD COLUMN producer TEXT NOT NULL DEFAULT 'unknown'",
        "project_id": "ALTER TABLE outbox ADD COLUMN project_id TEXT NOT NULL DEFAULT ''",
        "correlation_id": "ALTER TABLE outbox ADD COLUMN correlation_id TEXT",
        "causation_id": "ALTER TABLE outbox ADD COLUMN causation_id TEXT",
    }
    for name, statement in needed.items():
        if name not in columns:
            connection.execute(statement)
    connection.execute(
        "UPDATE outbox SET occurred_at=created_at WHERE occurred_at IS NULL OR occurred_at=''"
    )
    connection.execute("CREATE INDEX IF NOT EXISTS outbox_project_seq ON outbox(project_id, seq)")


def append(
    connection,
    *,
    event_type: str,
    producer: str,
    project_id: str,
    aggregate_type: str,
    aggregate_id: str,
    payload: dict,
    correlation_id: str | None = None,
    causation_id: str | None = None,
) -> dict:
    event_id = str(uuid4())
    now = utc_now()
    connection.execute(
        """INSERT INTO outbox (
               event_id, event_type, event_version, occurred_at, producer, project_id,
               correlation_id, causation_id, aggregate_type, aggregate_id, payload, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (event_id, event_type, EVENT_VERSION, now, producer, project_id,
         correlation_id, causation_id, aggregate_type, aggregate_id,
         json.dumps(payload, sort_keys=True, separators=(",", ":")), now),
    )
    row = connection.execute(
        "SELECT * FROM outbox WHERE event_id=?", (event_id,),
    ).fetchone()
    _prune(connection, project_id)
    wake()
    return envelope(dict(row))


def read_after(connection, *, project_id: str, after_seq: int, limit: int = 50) -> list:
    rows = connection.execute(
        """SELECT * FROM outbox
           WHERE project_id=? AND seq > ?
           ORDER BY seq ASC LIMIT ?""",
        (project_id, after_seq, limit),
    ).fetchall()
    return [envelope(dict(row)) for row in rows]


def oldest_seq(connection, *, project_id: str) -> int | None:
    row = connection.execute(
        "SELECT MIN(seq) AS first FROM outbox WHERE project_id=?",
        (project_id,),
    ).fetchone()
    value = row["first"] if row else None
    return int(value) if value is not None else None


def pending(connection, *, limit: int = 50) -> list:
    rows = connection.execute(
        """SELECT * FROM outbox WHERE delivered_at IS NULL
           ORDER BY seq ASC LIMIT ?""",
        (limit,),
    ).fetchall()
    return [dict(row) for row in rows]


def mark_delivered(connection, event_id: str) -> None:
    connection.execute(
        "UPDATE outbox SET delivered_at=? WHERE event_id=? AND delivered_at IS NULL",
        (utc_now(), event_id),
    )


def envelope(row: dict) -> dict:
    payload = row["payload"]
    if isinstance(payload, str):
        payload = json.loads(payload)
    return {
        "event_id": row["event_id"],
        "event_type": row["event_type"],
        "event_version": row.get("event_version") or EVENT_VERSION,
        "occurred_at": row.get("occurred_at") or row["created_at"],
        "producer": row.get("producer") or "unknown",
        "correlation_id": row.get("correlation_id"),
        "causation_id": row.get("causation_id"),
        "project_id": row.get("project_id") or "",
        "seq": row["seq"],
        "aggregate_ref": {"type": row["aggregate_type"], "id": row["aggregate_id"]},
        "payload": payload,
    }


def wake() -> None:
    with _wake:
        _wake.notify_all()


def wait(timeout: float) -> bool:
    with _wake:
        return _wake.wait(timeout)


def _prune(connection, project_id: str) -> None:
    count = connection.execute(
        "SELECT COUNT(*) AS total FROM outbox WHERE project_id=?",
        (project_id,),
    ).fetchone()["total"]
    if count <= RETENTION_MAX:
        return
    surplus = count - RETENTION_MAX
    connection.execute(
        """DELETE FROM outbox WHERE seq IN (
               SELECT seq FROM outbox WHERE project_id=? ORDER BY seq ASC LIMIT ?
           )""",
        (project_id, surplus),
    )
