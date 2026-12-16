import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zlib
from contextlib import closing
from copy import deepcopy
from pathlib import Path

import rfc8785
from jsonschema import ValidationError

from dataset_prototype import HEADER, decode_chunk, manifest_hash, validate_complete, validate_manifest
from dataset_recovery_fixture import create_finalizing_row, publish, recover


FIXTURES = Path(__file__).parent / "fixtures"


class DatasetReviewTests(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads((FIXTURES / "manifest-v0.json").read_bytes())
        self.chunk = bytes.fromhex((FIXTURES / "chunk-v0.hex").read_text(encoding="ascii"))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.staging = self.root / "staging"
        self.destination = self.root / "published"
        self.relative = self.manifest["chunks"][0]["relative_path"]
        self.chunk_file = self.staging / self.relative
        self.chunk_file.parent.mkdir(parents=True)
        self.chunk_file.write_bytes(self.chunk)
        self.database = self.root / "fixture.sqlite"
        self.dataset_id = self.manifest["dataset_id"]

    def rehash(self):
        self.manifest["manifest_hash"]["value"] = manifest_hash(self.manifest)

    def metadata(self):
        with closing(sqlite3.connect(self.database)) as connection:
            return connection.execute(
                "SELECT status, finalized_at, manifest_hash, total_bytes, diagnostic FROM fixture_metadata",
            ).fetchone()

    def test_sb_m0_data_001_time_base_and_counts(self):
        time_base = self.manifest["time_base"]
        time_base.update(t0_ns=50, period_ns=2_000_000)
        self.manifest["sampling"]["rate_hz"] = 500
        self.rehash()
        validate_complete(self.manifest, self.staging)
        _, first, count, _, _, _ = decode_chunk(self.chunk)
        self.assertEqual(
            [time_base["t0_ns"] + i * time_base["period_ns"] for i in range(first, first + count)],
            [50],
        )
        self.manifest["sampling"]["rate_hz"] = 1000
        self.rehash()
        with self.assertRaisesRegex(ValueError, "DATASET_PROFILE_UNSUPPORTED"):
            validate_complete(self.manifest, self.staging)
        self.manifest["sampling"]["rate_hz"] = 500
        self.manifest["channels"][0]["sample_count"] = 2
        self.rehash()
        with self.assertRaisesRegex(ValueError, "Channel counts mismatch"):
            validate_complete(self.manifest, self.staging)

    def test_sb_m0_data_004_header_and_quality(self):
        for field, value in (
            (0, b"INVALID!"), (1, 1), (2, 47), (5, 0), (6, 0),
            (7, 1), (8, 4), (10, b"\x01\0\0\0"),
        ):
            fields = list(HEADER.unpack_from(self.chunk))
            fields[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                decode_chunk(HEADER.pack(*fields) + self.chunk[48:])
        for payload in (b"\0\0\0\0\x05", b"\0\0\x80\x3f\x01", b"\0\0\x80\x7f\0"):
            fields = list(HEADER.unpack_from(self.chunk))
            fields[9] = zlib.crc32(payload)
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                decode_chunk(HEADER.pack(*fields) + payload)

    def test_sb_m0_data_004_integrity_events(self):
        integrity = self.manifest["integrity"]
        integrity.update(status="incomplete", duplicate_sample_count=2,
                         sequence_error_count=1, source_restart_count=1)
        for kind, count, index in (
            ("DUPLICATE", 2, 0), ("OUT_OF_ORDER", 1, 0), ("SOURCE_RESTARTED", 1, None),
        ):
            integrity["integrity_events"].append({
                "event_type": kind, "count": count, "sample_index": index,
                "occurred_at": self.manifest["finalized_at"],
            })
        for status in ("incomplete", "corrupt"):
            integrity["status"] = status
            self.rehash()
            validate_manifest(self.manifest)
            with self.assertRaisesRegex(ValueError, "not complete"):
                validate_complete(self.manifest, self.staging)
        integrity["status"] = "complete"
        self.rehash()
        with self.assertRaises(ValidationError):
            validate_manifest(self.manifest)
        integrity.update(status="incomplete", duplicate_sample_count=1)
        self.rehash()
        with self.assertRaisesRegex(ValueError, "event counters"):
            validate_manifest(self.manifest)

    def test_sb_m0_data_005_rfc8785_vectors(self):
        vectors = json.loads((FIXTURES / "jcs-vectors.json").read_bytes())
        for vector in vectors:
            with self.subTest(vector=vector["name"]):
                self.assertEqual(rfc8785.dumps(vector["input"]), vector["canonical"].encode())

    def test_sb_m0_data_008_traversal_and_duplicates(self):
        entry = self.manifest["chunks"][0]
        for path in ("../outside.bin", "chunks/../outside.bin", "/outside.bin",
                     "C:/outside.bin", "chunks\\..\\outside.bin", "chunks/file.bin:stream"):
            entry["relative_path"] = path
            self.rehash()
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "Invalid relative"):
                validate_complete(self.manifest, self.staging)
        entry["relative_path"] = self.relative
        self.manifest["chunks"].append(deepcopy(entry))
        self.manifest["integrity"].update(
            total_chunk_count=2, total_sample_count=2, total_bytes=2 * len(self.chunk),
        )
        self.manifest["channels"][0]["sample_count"] = 2
        self.rehash()
        with self.assertRaisesRegex(ValueError, "Duplicate Chunk path"):
            validate_complete(self.manifest, self.staging)
        self.chunk_file.with_name("duplicate.bin").write_bytes(self.chunk)
        self.manifest["chunks"][1]["relative_path"] = "chunks/duplicate.bin"
        self.rehash()
        with self.assertRaisesRegex(ValueError, "Chunk metadata mismatch"):
            validate_complete(self.manifest, self.staging)

    def test_sb_m0_data_008_symlinks(self):
        for target, directory in ((self.chunk_file, False), (self.chunk_file.parent, True)):
            alias = self.staging / "alias"
            try:
                alias.symlink_to(target, target_is_directory=directory)
            except OSError as exc:
                if os.name == "nt" and exc.winerror in (5, 1314):
                    self.skipTest(f"Windows symlink privilege unavailable: {exc}")
                raise
            self.manifest["chunks"][0]["relative_path"] = (
                f"alias/{self.chunk_file.name}" if directory else "alias"
            )
            self.rehash()
            with self.assertRaisesRegex(ValueError, "Linked Dataset path"):
                validate_complete(self.manifest, self.staging)
            if directory and os.name == "nt":
                alias.rmdir()
            else:
                alias.unlink()

    def test_sb_m0_data_006_commit_failure_and_recovery(self):
        def deny_commit(connection):
            def authorize(action, argument, *_):
                if action == sqlite3.SQLITE_TRANSACTION and argument == "COMMIT":
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK

            connection.set_authorizer(authorize)

        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        with self.assertRaisesRegex(sqlite3.DatabaseError, "not authorized"):
            publish(self.database, self.manifest, self.staging, self.destination, deny_commit)
        self.assertEqual(self.metadata(), ("finalizing", None, None, None, None))
        self.assertFalse(self.staging.exists())
        validate_complete(self.manifest, self.destination)
        recover(self.database, self.destination, self.dataset_id)
        row = self.metadata()
        self.assertEqual(row[:4], ("incomplete", None, None, None))
        self.assertTrue(row[4])
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata(), row)

    def test_sb_m0_data_006_process_exit_after_rename(self):
        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        worker = """
import json, os, sys
from pathlib import Path
from dataset_recovery_fixture import publish
database, staging, destination = map(Path, sys.argv[1:])
publish(database, json.load(sys.stdin), staging, destination, lambda connection: os._exit(73))
"""
        result = subprocess.run(
            [sys.executable, "-c", worker, str(self.database), str(self.staging), str(self.destination)],
            cwd=Path(__file__).resolve().parent, input=json.dumps(self.manifest),
            capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(result.returncode, 73, result.stderr)
        self.assertEqual(self.metadata(), ("finalizing", None, None, None, None))
        validate_complete(self.manifest, self.destination)
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata()[:4], ("incomplete", None, None, None))

    def test_sb_m0_data_004_recovery_marks_corrupt(self):
        def damage_then_fail(connection):
            (self.destination / self.relative).write_bytes(self.chunk[:-1])
            raise sqlite3.OperationalError("injected")

        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        with self.assertRaises(sqlite3.OperationalError):
            publish(self.database, self.manifest, self.staging, self.destination, damage_then_fail)
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata()[:4], ("corrupt", None, None, None))
        self.assertEqual((self.destination / self.relative).read_bytes(), self.chunk[:-1])

    def test_sb_m0_data_006_successful_commit_survives_restart(self):
        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        publish(self.database, self.manifest, self.staging, self.destination, lambda connection: None)
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata(), (
            "complete", self.manifest["finalized_at"], self.manifest["manifest_hash"]["value"],
            len(self.chunk), None,
        ))

    def test_sb_m0_data_006_staging_inventory_and_recording_tail(self):
        from dataset_prototype import finalize_fixture

        marker = self.staging / "extra.tmp"
        marker.write_bytes(b"diagnostic")
        with self.assertRaisesRegex(ValueError, "Unexpected staging"):
            finalize_fixture(self.manifest, self.staging, self.destination, self.fail)
        self.assertEqual(marker.read_bytes(), b"diagnostic")
        marker.unlink()
        with self.assertRaisesRegex(ValueError, "recording bounds"):
            finalize_fixture(
                self.manifest, self.staging, self.destination, self.fail,
                workspace=self.root, recording_bounds=(0, 2),
            )
        self.assertFalse(self.destination.exists())

    def test_sb_m0_data_006_file_phase_failures(self):
        from dataset_prototype import finalize_fixture

        for phase in ("chunk_sync", "manifest_write", "manifest_flush", "rename"):
            with self.subTest(phase=phase):
                def fail_at(current):
                    if current == phase:
                        raise OSError(phase)

                with self.assertRaisesRegex(OSError, phase):
                    finalize_fixture(
                        self.manifest, self.staging, self.destination, self.fail,
                        checkpoint=fail_at,
                    )
                self.assertFalse(self.destination.exists())
                self.assertEqual(self.chunk_file.read_bytes(), self.chunk)
                (self.staging / "manifest.json").unlink(missing_ok=True)

    def test_sb_m0_data_003_uint64_index_boundary(self):
        from dataset_prototype import encode_chunk

        highest = (1 << 64) - 1
        rows = [[(0.0, 1), (0.0, 3)]]
        chunk = encode_chunk((1 << 32) - 1, highest, rows)
        self.assertEqual(decode_chunk(chunk)[0:4], ((1 << 32) - 1, highest, 1, 2))
        with self.assertRaisesRegex(ValueError, "uint64"):
            encode_chunk(0, highest, rows * 2)

    def test_sb_m0_data_008_bounded_chunk_read(self):
        with self.assertRaisesRegex(ValueError, "fixture read limit"):
            validate_complete(self.manifest, self.staging, max_chunk_bytes=len(self.chunk) - 1)
        validate_complete(self.manifest, self.staging, max_chunk_bytes=len(self.chunk))

    def test_sb_m0_rec_002_complete_damage_blocks_replay(self):
        from dataset_recovery_fixture import replayable

        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        publish(self.database, self.manifest, self.staging, self.destination, lambda connection: None)
        self.assertTrue(replayable(self.database, self.dataset_id))
        (self.destination / self.relative).unlink()
        recover(self.database, self.destination, self.dataset_id)
        self.assertFalse(replayable(self.database, self.dataset_id))
        self.assertEqual(self.metadata()[0], "complete")
        snapshot = self.metadata()
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata(), snapshot)

    def test_sb_m0_eng_007_zero_sample_interruption_and_orphans(self):
        from dataset_recovery_fixture import orphan_directories

        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 1))
        self.chunk_file.unlink()
        orphan = self.root / "orphan"
        orphan.mkdir()
        for state in ("pending", "recording"):
            with closing(sqlite3.connect(self.database)) as connection, connection:
                connection.execute("UPDATE fixture_metadata SET status=?", (state,))
            recover(self.database, self.destination, self.dataset_id)
            self.assertEqual(self.metadata()[:4], ("incomplete", None, None, None))
        self.assertEqual(orphan_directories(self.root, {self.staging.name}), ["orphan"])
        self.assertTrue(orphan.is_dir())
        self.assertFalse((self.staging / "manifest.json").exists())

    def test_sb_m0_data_001_multichannel_multichunk_and_sequence_errors(self):
        from dataset_prototype import encode_chunk

        first, second = self.manifest["channels"][0], deepcopy(self.manifest["channels"][0])
        second.update(channel_id=self.manifest["project_id"], layout_index=1, sample_count=2,
                      decode_error_count=1)
        first["sample_count"] = 2
        self.manifest["channels"].append(second)
        chunks = self.manifest["chunks"]
        chunks.append(deepcopy(chunks[0]))
        chunks[1]["relative_path"] = "chunks/second.bin"
        rows = [[(1.0, 0), (2.0, 0)], [(3.0, 0), (0.0, 3)]]
        start = 42
        for index, entry in enumerate(chunks):
            chunk = encode_chunk(index, start + index, [rows[index]])
            (self.staging / entry["relative_path"]).write_bytes(chunk)
            self.assertEqual(decode_chunk(chunk)[-1], rows[index])
            entry.update(chunk_index=index, first_sample_index=start + index, byte_size=len(chunk),
                         payload_crc32=decode_chunk(chunk)[4])
        self.manifest["integrity"].update(total_chunk_count=2, total_sample_count=2,
                                         total_bytes=sum(entry["byte_size"] for entry in chunks))
        self.rehash()
        validate_complete(self.manifest, self.staging)
        for first_index in (start, start + 2):
            (self.staging / chunks[1]["relative_path"]).write_bytes(
                encode_chunk(1, first_index, [rows[1]]),
            )
            with self.assertRaisesRegex(ValueError, "Chunk metadata mismatch"):
                validate_complete(self.manifest, self.staging)
        from dataset_prototype import finalize_fixture
        (self.staging / chunks[1]["relative_path"]).write_bytes(encode_chunk(1, start + 1, [rows[1]]))
        with self.assertRaisesRegex(ValueError, "recording bounds"):
            finalize_fixture(
                self.manifest, self.staging, self.destination, self.fail,
                recording_bounds=(start - 1, start + 2),
            )
        completed = []
        finalize_fixture(
            self.manifest, self.staging, self.destination, completed.append,
            recording_bounds=(start, start + 2),
        )
        self.assertEqual(completed, [self.manifest])
        validate_complete(self.manifest, self.destination)

    def test_sb_m0_data_005_manifest_schema_errors(self):
        original = deepcopy(self.manifest)
        for key, value in (("format_version", 1), ("sampling", []), ("created_at", None)):
            self.manifest = deepcopy(original)
            if value is None:
                del self.manifest[key]
            else:
                self.manifest[key] = value
            with self.subTest(key=key), self.assertRaises(ValidationError):
                validate_manifest(self.manifest)
        self.manifest = original
        self.manifest["finalized_at"] = "2020-01-01T00:00:00Z"
        self.rehash()
        with self.assertRaisesRegex(ValueError, "before creation"):
            validate_manifest(self.manifest)


    def test_sb_m0_data_005_jcs_safe_integer_boundary(self):
        self.manifest["time_base"]["t0_ns"] = (1 << 53) - 1
        self.rehash()
        validate_manifest(self.manifest)
        self.manifest["time_base"]["t0_ns"] += 1
        with self.assertRaisesRegex(ValueError, "JCS safe range"):
            manifest_hash(self.manifest)


    def test_sb_m0_data_006_sqlite_rejects_self_consistent_truncated_recording(self):
        validate_complete(self.manifest, self.staging)
        create_finalizing_row(self.database, self.manifest, recording_bounds=(0, 2))
        with self.assertRaisesRegex(ValueError, "recording bounds"):
            publish(self.database, self.manifest, self.staging, self.destination, self.fail)
        self.assertFalse(self.destination.exists())
        self.assertEqual(self.chunk_file.read_bytes(), self.chunk)
        recover(self.database, self.destination, self.dataset_id)
        self.assertEqual(self.metadata()[:4], ("incomplete", None, None, None))
