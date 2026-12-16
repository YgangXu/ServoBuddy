"""SQLite fault-injection fixture for the §5.2 publication boundary."""

import json
import sqlite3
from contextlib import closing

from jsonschema import ValidationError

from dataset_prototype import _contained_file, finalize_fixture, validate_complete


def create_finalizing_row(database, manifest, *, recording_bounds):
    # Independently observed recording start and exclusive stop.
    first, end = recording_bounds
    if not 0 <= first < end <= 2**64:
        raise ValueError("Invalid recording bounds")
    with closing(sqlite3.connect(database)) as connection, connection:
        connection.execute(
            """CREATE TABLE fixture_metadata (
                dataset_id TEXT PRIMARY KEY, expected_hash TEXT NOT NULL,
                status TEXT NOT NULL, first_index TEXT NOT NULL, end_index TEXT NOT NULL, finalized_at TEXT, manifest_hash TEXT,
                total_bytes INTEGER, diagnostic TEXT
            )"""
        )
        connection.execute(
            """INSERT INTO fixture_metadata
               (dataset_id, expected_hash, status, first_index, end_index)
               VALUES (?, ?, 'finalizing', ?, ?)""",
            (manifest["dataset_id"], manifest["manifest_hash"]["value"], str(first), str(end)),
        )


def publish(database, manifest, staging, destination, before_commit):
    def commit_metadata(published):
        with closing(sqlite3.connect(database)) as connection, connection:
            cursor = connection.execute(
                """UPDATE fixture_metadata
                   SET status='complete', finalized_at=?, manifest_hash=?, total_bytes=?
                   WHERE dataset_id=? AND expected_hash=? AND status='finalizing'""",
                (
                    published["finalized_at"], published["manifest_hash"]["value"],
                    published["integrity"]["total_bytes"], published["dataset_id"],
                    published["manifest_hash"]["value"],
                ),
            )
            if cursor.rowcount != 1:
                raise RuntimeError("Missing or conflicting finalizing row")
            before_commit(connection)

    with closing(sqlite3.connect(database)) as connection:
        bounds = connection.execute(
            """SELECT first_index, end_index FROM fixture_metadata
               WHERE dataset_id=? AND expected_hash=? AND status='finalizing'""",
            (manifest["dataset_id"], manifest["manifest_hash"]["value"]),
        ).fetchone()
    if bounds is None:
        raise ValueError("Missing trusted recording bounds")
    finalize_fixture(
        manifest, staging, destination, commit_metadata,
        recording_bounds=tuple(map(int, bounds)),
    )


def recover(database, destination, dataset_id):
    """On fixture restart, preserve the files and close an interrupted Finalize."""
    with closing(sqlite3.connect(database)) as connection, connection:
        row = connection.execute(
            "SELECT status, expected_hash FROM fixture_metadata WHERE dataset_id=?", (dataset_id,),
        ).fetchone()
        if row is None or row[0] not in {"pending", "recording", "finalizing", "complete"}:
            return
        status = "incomplete"
        diagnostic = "Finalize interrupted before metadata commit"
        try:
            if destination.is_symlink() or destination.is_junction():
                raise ValueError("Linked Dataset directory")
            manifest_file = _contained_file(destination, "manifest.json")
            manifest = json.loads(manifest_file.read_bytes())
            validate_complete(manifest, destination)
            if (manifest["dataset_id"], manifest["manifest_hash"]["value"]) != (dataset_id, row[1]):
                raise ValueError("Published Manifest identity mismatch")
            if row[0] == "complete":
                return
        except OSError as exc:
            diagnostic = f"Finalize could not verify files: {exc.__class__.__name__}"
        except (ValidationError, ValueError, KeyError, TypeError) as exc:
            status = "corrupt"
            diagnostic = f"Finalize found invalid data: {exc.__class__.__name__}"
        connection.execute(
            """UPDATE fixture_metadata SET status=?, diagnostic=?
               WHERE dataset_id=? AND status=?""",
            ("corrupt" if row[0] == "complete" else status, diagnostic, dataset_id, row[0]),
        )


def replayable(database, dataset_id):
    with closing(sqlite3.connect(database)) as connection:
        return connection.execute(
            "SELECT 1 FROM fixture_metadata WHERE dataset_id=? AND status='complete' AND diagnostic IS NULL",
            (dataset_id,),
        ).fetchone() is not None


def orphan_directories(workspace, referenced):
    """Return unowned directories for quarantine review without moving data."""
    return sorted(
        path.name for path in workspace.iterdir()
        if path.is_dir() and not path.is_symlink() and not path.is_junction()
        and path.name not in referenced
    )
