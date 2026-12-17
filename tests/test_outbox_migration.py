"""Workspaces created before the SSE Outbox schema must start and recover tasks."""

import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.task_engine import TaskEngine

PROJECT = "11111111-1111-4111-8111-111111111111"
LEGACY_OUTBOX = """CREATE TABLE outbox (
    event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL,
    aggregate_type TEXT NOT NULL, aggregate_id TEXT NOT NULL,
    payload TEXT NOT NULL, created_at TEXT NOT NULL, delivered_at TEXT
)"""


class LegacyOutboxMigration(unittest.TestCase):
    def test_restart_recovery_on_legacy_outbox(self):
        with tempfile.TemporaryDirectory() as root:
            database = Path(root) / "tasks.sqlite"
            engine = TaskEngine(database, PROJECT)
            accepted = engine.create(task_type="dataset.import", snapshot={}, request={"n": 1},
                                     idempotency_key="legacy-outbox-0001")
            with closing(sqlite3.connect(database)) as connection, connection:
                connection.execute("DROP TABLE outbox")
                connection.execute(LEGACY_OUTBOX)
                connection.execute(
                    "INSERT INTO outbox VALUES ('e-old', 'task.succeeded', 'task', 't-old', '{}', "
                    "'2026-12-01T00:00:00Z', NULL)")
                connection.execute("UPDATE tasks SET status='running' WHERE task_id=?", (accepted["task_id"],))

            restarted = TaskEngine(database, PROJECT)
            restarted.recover_startup(lambda task_id, connection: None)

            with closing(sqlite3.connect(database)) as connection:
                rows = connection.execute(
                    "SELECT event_id, event_version, project_id, aggregate_id FROM outbox ORDER BY seq").fetchall()
            self.assertEqual(rows[0][:2], ("e-old", "1.0"))
            recovered = [row for row in rows if row[3] == accepted["task_id"]]
            self.assertTrue(recovered)
            self.assertTrue(all(row[1] == "1.0" and row[2] == PROJECT for row in recovered))


if __name__ == "__main__":
    unittest.main()
