"""Fixed-vector checks for the provisional section 5.2 wire layout."""

import struct
import unittest
import zlib
from pathlib import Path


class BinaryChunkFixtureTests(unittest.TestCase):
    def test_sb_m0_data_003_header_fixture(self):
        fixture = Path(__file__).parent / "fixtures" / "chunk-v0.hex"
        chunk = bytes.fromhex(fixture.read_text(encoding="ascii"))
        header, payload = chunk[:48], chunk[48:]
        fields = struct.unpack("<8sHHIQIHHQI4s", header)
        self.assertEqual(
            fields,
            (b"SBDSCH0\x00", 0, 48, 0, 0, 1, 1, 0, 5, 0x7FC9C6A1, bytes(4)),
        )
        self.assertEqual(len(payload), fields[8])
        self.assertEqual(struct.unpack("<fB", payload), (1.0, 0))
        self.assertEqual(zlib.crc32(payload), fields[9])

    def test_sb_m0_data_008_crc_standard_vector(self):
        self.assertEqual(zlib.crc32(b"123456789"), 0xCBF43926)
