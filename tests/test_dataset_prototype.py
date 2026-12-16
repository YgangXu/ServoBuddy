import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from jsonschema import ValidationError

from dataset_prototype import (
    decode_chunk,
    encode_chunk,
    finalize_fixture,
    manifest_hash,
    require_uniform,
    validate_complete,
)


FIXTURES = Path(__file__).parent / "fixtures"


class DatasetPrototypeTests(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads((FIXTURES / "manifest-v0.json").read_text(encoding="ascii"))
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.staging = Path(temporary) / "staging"
        self.chunk_path = self.staging / self.manifest["chunks"][0]["relative_path"]
        self.chunk_path.parent.mkdir(parents=True)
        self.chunk = bytes.fromhex((FIXTURES / "chunk-v0.hex").read_text(encoding="ascii"))
        self.chunk_path.write_bytes(self.chunk)
        self.destination = self.staging.with_name("published")

    def test_sb_m0_data_001_and_003_round_trip(self):
        require_uniform([1000, 1000], ["simulator", "simulator"], True)
        self.assertEqual(encode_chunk(0, 0, [[(1.0, 0)]]), self.chunk)
        self.assertEqual(decode_chunk(self.chunk)[-1], [(1.0, 0)])
        rows = [[(1.0, 0), (0.0, 1)], [(2.0, 2), (3.0, 4)]]
        self.assertEqual(decode_chunk(encode_chunk(0, 0, rows))[-1], rows[0] + rows[1])
        validate_complete(self.manifest, self.staging)

    def test_sb_m0_data_002_rejects_incompatible_inputs(self):
        for rates, clocks, regular in (
            ([1000, 2000], ["a", "a"], True),
            ([1000, 1000], ["a", "b"], True),
            ([1000], ["a"], False),
        ):
            with self.subTest(rates=rates, clocks=clocks, regular=regular):
                with self.assertRaisesRegex(ValueError, "^DATASET_PROFILE_UNSUPPORTED$"):
                    require_uniform(rates, clocks, regular)

    def test_sb_m0_data_004_rejects_damaged_chunk_before_publication(self):
        commit = Mock()
        for damaged in (self.chunk[:47], self.chunk[:-1], self.chunk[:-1] + b"\x01"):
            with self.subTest(damaged=damaged.hex()):
                self.chunk_path.write_bytes(damaged)
                with self.assertRaises(ValueError):
                    finalize_fixture(self.manifest, self.staging, self.destination, commit)
                commit.assert_not_called()
                self.assertFalse(self.destination.exists())

    def test_sb_m0_data_005_cross_language_hash_and_channel_counts(self):
        self.assertEqual(manifest_hash(self.manifest), self.manifest["manifest_hash"]["value"])
        self.manifest["channels"][0]["missing_count"] = 1
        self.manifest["manifest_hash"]["value"] = manifest_hash(self.manifest)
        with self.assertRaisesRegex(ValueError, "Channel counts mismatch"):
            validate_complete(self.manifest, self.staging)

    def test_sb_m0_data_006_rename_precedes_completion(self):
        commit = Mock(side_effect=RuntimeError("injected metadata failure"))
        with self.assertRaisesRegex(RuntimeError, "injected metadata failure"):
            finalize_fixture(self.manifest, self.staging, self.destination, commit)
        self.assertFalse(self.staging.exists())
        self.assertTrue((self.destination / "manifest.json").is_file())
        commit.assert_called_once_with(self.manifest)
        validate_complete(self.manifest, self.destination)

    def test_finalize_commits_only_after_files_are_published(self):
        def commit(manifest):
            self.assertFalse(self.staging.exists())
            self.assertEqual(
                json.loads((self.destination / "manifest.json").read_bytes()), manifest,
            )
            validate_complete(manifest, self.destination)

        committed = Mock(side_effect=commit)
        finalize_fixture(self.manifest, self.staging, self.destination, committed)
        committed.assert_called_once_with(self.manifest)

    def test_sb_m0_data_008_rejects_invalid_crc_encoding_and_layout(self):
        entry = self.manifest["chunks"][0]
        crc = entry["payload_crc32"]
        for invalid in ("7FC9C6A1", -1, 2**32):
            with self.subTest(crc=invalid), self.assertRaises(ValidationError):
                entry["payload_crc32"] = invalid
                validate_complete(self.manifest, self.staging)
        entry["payload_crc32"] = crc
        self.manifest["storage"]["container_layout"] = "single_file"
        with self.assertRaises(ValidationError):
            validate_complete(self.manifest, self.staging)

    def test_sb_m0_data_008_cross_checks_multiple_files_and_total_bytes(self):
        chunk = encode_chunk(1, 1, [[(0.0, 1)]])
        relative = "chunks/00000001.bin"
        (self.staging / relative).write_bytes(chunk)
        self.manifest["chunks"].append({
            "chunk_index": 1, "relative_path": relative, "byte_size": len(chunk),
            "first_sample_index": 1, "sample_count": 1,
            "payload_crc32": decode_chunk(chunk)[4],
        })
        self.manifest["channels"][0].update(sample_count=2, missing_count=1)
        integrity = self.manifest["integrity"]
        integrity.update(
            total_sample_count=2, total_chunk_count=2, total_bytes=len(self.chunk) + len(chunk),
        )
        self.manifest["manifest_hash"]["value"] = manifest_hash(self.manifest)
        validate_complete(self.manifest, self.staging)

        integrity["total_bytes"] -= 1
        self.manifest["manifest_hash"]["value"] = manifest_hash(self.manifest)
        with self.assertRaisesRegex(ValueError, "Manifest totals mismatch"):
            validate_complete(self.manifest, self.staging)
