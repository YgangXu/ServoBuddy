"""Contract tests for Dataset Binary Chunk v0.

Covers SB-M0-DATA-002, SB-M0-DATA-003, SB-M0-DATA-004, and SB-M0-DATA-008.
"""

from __future__ import annotations

import struct
import zlib

import pytest

from contracts.dataset.binary_chunk import (
    CHUNK_HEADER_BYTES,
    CLOCK_UNCERTAIN,
    DECODE_ERROR,
    MISSING,
    SATURATED,
    VALID,
    ChunkCorrupt,
    crc32_iso_hdlc,
    decode_chunk,
    encode_chunk,
)
from contracts.dataset.layout import LayoutRejected, MultiFileChunk, validate_mvp0_multi_file
from contracts.dataset.profile import DatasetProfileUnsupported, UniformProfile, require_mvp0_uniform_profile

# Independent of encode_chunk. Header fields and zlib-equivalent CRC were
# frozen from the §5.2 layout: two samples, one channel, values 1.0/VALID
# and +0.0/MISSING.
FIXED_CHUNK = bytes.fromhex(
    "534244534348300000003000000000000000000000000000"
    "02000000010000000a0000000000000081089d9900000000"
    "0000803f000000000001"
)


def test_sb_m0_data_008_crc32_iso_hdlc_standard_vector() -> None:
    assert zlib.crc32(b"123456789") & 0xFFFFFFFF == 0xCBF43926
    assert crc32_iso_hdlc(b"123456789") == 0xCBF43926
    assert crc32_iso_hdlc(FIXED_CHUNK[CHUNK_HEADER_BYTES:]) == zlib.crc32(FIXED_CHUNK[CHUNK_HEADER_BYTES:]) & 0xFFFFFFFF


def test_sb_m0_data_003_header_matches_fixed_vector() -> None:
    encoded = encode_chunk(
        [[(1.0, VALID)], [(0.0, MISSING)]],
        chunk_index=0,
        first_sample_index=0,
    )
    assert len(FIXED_CHUNK) == CHUNK_HEADER_BYTES + 10
    assert encoded == FIXED_CHUNK
    decoded = decode_chunk(FIXED_CHUNK)
    assert decoded.chunk_index == 0
    assert decoded.first_sample_index == 0
    assert decoded.channel_count == 1
    assert decoded.payload_crc32 == 0x999D0881
    assert decoded.samples == (((1.0, VALID),), ((0.0, MISSING),))


def test_sb_m0_data_008_manifest_example_zero_payload_crc_and_size() -> None:
    samples = [[(0.0, VALID)] for _ in range(60_000)]
    encoded = encode_chunk(samples, chunk_index=0, first_sample_index=0)
    decoded = decode_chunk(encoded)
    assert len(encoded) == 300_048
    assert decoded.payload_crc32 == 4_138_918_651
    assert crc32_iso_hdlc(b"\x00" * 300_000) == 4_138_918_651
    validate_mvp0_multi_file(
        [
            MultiFileChunk(
                chunk_index=0,
                relative_path="chunks/00000000.bin",
                byte_size=300_048,
                first_sample_index=0,
                sample_count=60_000,
                channel_count=1,
                payload_crc32=decoded.payload_crc32,
            )
        ],
        total_bytes=300_048,
    )


def test_sb_m0_data_008_header_crc_is_uint32_matching_payload() -> None:
    encoded = encode_chunk(
        [[(1.5, SATURATED), (-2.0, CLOCK_UNCERTAIN)]],
        chunk_index=3,
        first_sample_index=10,
    )
    decoded = decode_chunk(encoded)
    header_crc = struct.unpack_from("<I", encoded, 40)[0]
    assert header_crc == decoded.payload_crc32
    assert 0 <= header_crc <= 0xFFFFFFFF
    assert header_crc == crc32_iso_hdlc(encoded[CHUNK_HEADER_BYTES:])


def test_sb_m0_data_008_multi_file_layout_rules() -> None:
    chunks = [
        MultiFileChunk(
            chunk_index=0,
            relative_path="chunks/00000000.bin",
            byte_size=48 + 2 * 5,
            first_sample_index=0,
            sample_count=2,
            channel_count=1,
            payload_crc32=0x999D0881,
        ),
        MultiFileChunk(
            chunk_index=1,
            relative_path="chunks/00000001.bin",
            byte_size=48 + 1 * 2 * 5,
            first_sample_index=2,
            sample_count=1,
            channel_count=2,
            payload_crc32=1,
        ),
    ]
    validate_mvp0_multi_file(chunks, total_bytes=58 + 58)

    with pytest.raises(LayoutRejected) as offset_error:
        validate_mvp0_multi_file(
            [MultiFileChunk(0, 1, 1, 53, 0, 1, relative_path="chunks/0.bin", offset=0)],
            total_bytes=53,
        )
    assert offset_error.value.reason == "offset_forbidden"

    with pytest.raises(LayoutRejected) as path_error:
        validate_mvp0_multi_file(
            [MultiFileChunk(0, 1, 1, 53, 0, 1, relative_path=None)],
            total_bytes=53,
        )
    assert path_error.value.reason == "relative_path_required"

    with pytest.raises(LayoutRejected) as total_error:
        validate_mvp0_multi_file(chunks, total_bytes=1)
    assert total_error.value.reason == "total_bytes"

    with pytest.raises(LayoutRejected) as crc_error:
        validate_mvp0_multi_file(
            [MultiFileChunk(0, 1, 1, 53, 0, -1, relative_path="chunks/0.bin")],
            total_bytes=53,
        )
    assert crc_error.value.reason == "crc_encoding"

    with pytest.raises(LayoutRejected) as path_escape:
        validate_mvp0_multi_file(
            [MultiFileChunk(0, 1, 1, 53, 0, 1, relative_path="../chunks/0.bin")],
            total_bytes=53,
        )
    assert path_escape.value.reason == "path_not_relative"


def test_sb_m0_data_004_truncated_bad_crc_and_bad_length_are_corrupt() -> None:
    encoded = encode_chunk([[(1.0, VALID)]], chunk_index=0, first_sample_index=0)

    with pytest.raises(ChunkCorrupt) as truncated:
        decode_chunk(encoded[:-1])
    assert truncated.value.reason == "truncated"

    with pytest.raises(ChunkCorrupt) as short_header:
        decode_chunk(encoded[:10])
    assert short_header.value.reason == "truncated"

    flipped = bytearray(encoded)
    flipped[-1] ^= 0x01
    with pytest.raises(ChunkCorrupt) as crc_error:
        decode_chunk(bytes(flipped))
    assert crc_error.value.reason == "crc_mismatch"
    assert crc_error.value.code == "DATASET_CHECKSUM_MISMATCH"

    bad_length = bytearray(encoded)
    bad_length[32:40] = struct.pack("<Q", 0)
    with pytest.raises(ChunkCorrupt) as length_error:
        decode_chunk(bytes(bad_length))
    assert length_error.value.reason == "length_mismatch"

    with pytest.raises(ChunkCorrupt) as trailing:
        decode_chunk(encoded + b"\x00")
    assert trailing.value.reason == "length_mismatch"


def test_sb_m0_data_003_rejects_illegal_header_fields() -> None:
    encoded = encode_chunk([[(1.0, VALID)]], chunk_index=0, first_sample_index=4)

    def expect(blob: bytes, reason: str) -> None:
        with pytest.raises(ChunkCorrupt) as error:
            decode_chunk(blob)
        assert error.value.reason == reason

    bad_magic = bytearray(encoded)
    bad_magic[0] = 0
    expect(bytes(bad_magic), "bad_magic")

    bad_version = bytearray(encoded)
    bad_version[8:10] = struct.pack("<H", 1)
    expect(bytes(bad_version), "bad_version")

    bad_header = bytearray(encoded)
    bad_header[10:12] = struct.pack("<H", 40)
    expect(bytes(bad_header), "bad_header_length")

    bad_flags = bytearray(encoded)
    bad_flags[30:32] = struct.pack("<H", 1)
    expect(bytes(bad_flags), "bad_flags")

    bad_reserved = bytearray(encoded)
    bad_reserved[44] = 1
    expect(bytes(bad_reserved), "bad_reserved")


def test_quality_and_value_rules() -> None:
    encoded = encode_chunk(
        [[(0.0, DECODE_ERROR)], [(3.25, VALID)]],
        chunk_index=1,
        first_sample_index=8,
    )
    assert decode_chunk(encoded).samples == (((0.0, DECODE_ERROR),), ((3.25, VALID),))

    with pytest.raises(ValueError):
        encode_chunk([[(1.0, MISSING)]], chunk_index=0, first_sample_index=0)
    with pytest.raises(ValueError):
        encode_chunk([[(-0.0, MISSING)]], chunk_index=0, first_sample_index=0)
    with pytest.raises(ValueError):
        encode_chunk([[(float("nan"), VALID)]], chunk_index=0, first_sample_index=0)
    with pytest.raises(ValueError):
        encode_chunk([[(0.0, 5)]], chunk_index=0, first_sample_index=0)

    illegal_quality = bytearray(encoded)
    illegal_quality[CHUNK_HEADER_BYTES + 4] = 9
    illegal_quality[40:44] = struct.pack("<I", crc32_iso_hdlc(bytes(illegal_quality[CHUNK_HEADER_BYTES:])))
    with pytest.raises(ChunkCorrupt) as quality_error:
        decode_chunk(bytes(illegal_quality))
    assert quality_error.value.reason == "illegal_quality"

    nonzero_missing = bytearray(encoded)
    nonzero_missing[CHUNK_HEADER_BYTES : CHUNK_HEADER_BYTES + 4] = struct.pack("<f", 1.0)
    nonzero_missing[40:44] = struct.pack("<I", crc32_iso_hdlc(bytes(nonzero_missing[CHUNK_HEADER_BYTES:])))
    with pytest.raises(ChunkCorrupt) as value_error:
        decode_chunk(bytes(nonzero_missing))
    assert value_error.value.reason == "illegal_value"


def test_sb_m0_data_002_rejects_async_and_multirate_profiles() -> None:
    accepted = UniformProfile(
        profile_id="simulator.uniform.float32.v0",
        clock_kind="monotonic",
        time_unit="ns",
        clock_domains=("simulator",),
        rates_hz=(1000,),
        channel_dtypes=("float32", "float32"),
    )
    require_mvp0_uniform_profile(accepted)

    rejected = [
        UniformProfile("other", "monotonic", "ns", ("simulator",), (1000,), ("float32",)),
        UniformProfile(
            "simulator.uniform.float32.v0",
            "monotonic",
            "ns",
            ("simulator",),
            (1000,),
            ("float32",),
            regular=False,
        ),
        UniformProfile(
            "simulator.uniform.float32.v0",
            "monotonic",
            "ns",
            ("simulator", "hardware"),
            (1000,),
            ("float32",),
        ),
        UniformProfile(
            "simulator.uniform.float32.v0",
            "monotonic",
            "ns",
            ("simulator",),
            (1000, 100),
            ("float32",),
        ),
        UniformProfile(
            "simulator.uniform.float32.v0",
            "wall",
            "ns",
            ("simulator",),
            (1000,),
            ("float32",),
        ),
        UniformProfile(
            "simulator.uniform.float32.v0",
            "monotonic",
            "ns",
            ("simulator",),
            (1000,),
            ("float64",),
        ),
    ]
    for profile in rejected:
        with pytest.raises(DatasetProfileUnsupported) as error:
            require_mvp0_uniform_profile(profile)
        assert error.value.code == "DATASET_PROFILE_UNSUPPORTED"
