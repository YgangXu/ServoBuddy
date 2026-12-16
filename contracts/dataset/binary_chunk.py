"""Binary Chunk v0 codec.

Layout and CRC match master document §5.2. Encode rejects samples that
the profile forbids. Decode classifies structural damage as corrupt.
"""

from __future__ import annotations

import math
import struct
from dataclasses import dataclass
from typing import Sequence

CHUNK_HEADER_BYTES = 48
SAMPLE_STRIDE_BYTES = 5
MAGIC = b"SBDSCH0\x00"
FORMAT_VERSION = 0
_HEADER_STRUCT = struct.Struct("<8sHHIQIHHQI4s")
_SAMPLE_STRUCT = struct.Struct("<fB")

VALID = 0
MISSING = 1
SATURATED = 2
DECODE_ERROR = 3
CLOCK_UNCERTAIN = 4
_QUALITY_CODES = frozenset({VALID, MISSING, SATURATED, DECODE_ERROR, CLOCK_UNCERTAIN})
_ZERO_VALUE_QUALITIES = frozenset({MISSING, DECODE_ERROR})
_ZERO_F32 = b"\x00\x00\x00\x00"


class ChunkCorrupt(Exception):
    """A chunk cannot be treated as structurally valid.

    ``code`` is set only for CRC failure, which the master document already
    names as ``DATASET_CHECKSUM_MISMATCH``. Other reasons stay diagnostic
    labels until an error-code review registers them.
    """

    def __init__(self, reason: str, message: str) -> None:
        self.reason = reason
        self.code = "DATASET_CHECKSUM_MISMATCH" if reason == "crc_mismatch" else None
        super().__init__(message)


@dataclass(frozen=True)
class DecodedChunk:
    chunk_index: int
    first_sample_index: int
    channel_count: int
    payload_crc32: int
    samples: tuple[tuple[tuple[float, int], ...], ...]


def crc32_iso_hdlc(data: bytes) -> int:
    """CRC-32/ISO-HDLC. ASCII ``123456789`` returns ``0xCBF43926``."""

    crc = 0xFFFFFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xEDB88320
            else:
                crc >>= 1
            crc &= 0xFFFFFFFF
    return crc ^ 0xFFFFFFFF


def encode_chunk(
    samples: Sequence[Sequence[tuple[float, int]]],
    *,
    chunk_index: int,
    first_sample_index: int,
    channel_count: int | None = None,
) -> bytes:
    """Encode one little-endian Binary Chunk v0."""

    _require_uint("chunk_index", chunk_index, 32)
    _require_uint("first_sample_index", first_sample_index, 64)
    resolved_channels = _channel_count(samples, channel_count)
    sample_count = len(samples)
    _require_uint("sample_count", sample_count, 32)
    payload = _encode_payload(samples, resolved_channels)
    payload_bytes = sample_count * resolved_channels * SAMPLE_STRIDE_BYTES
    if payload_bytes > 0xFFFFFFFFFFFFFFFF or len(payload) != payload_bytes:
        raise ValueError("payload length does not fit uint64")
    crc = crc32_iso_hdlc(payload)
    header = _HEADER_STRUCT.pack(
        MAGIC,
        FORMAT_VERSION,
        CHUNK_HEADER_BYTES,
        chunk_index,
        first_sample_index,
        sample_count,
        resolved_channels,
        0,
        payload_bytes,
        crc,
        b"\x00\x00\x00\x00",
    )
    if len(header) != CHUNK_HEADER_BYTES:
        raise RuntimeError("chunk header must be 48 bytes")
    return header + payload


def decode_chunk(data: bytes) -> DecodedChunk:
    """Decode one chunk. Structural damage raises ``ChunkCorrupt``."""

    if not isinstance(data, (bytes, bytearray)):
        raise TypeError("chunk must be bytes")
    blob = bytes(data)
    if len(blob) < CHUNK_HEADER_BYTES:
        raise ChunkCorrupt("truncated", "chunk is shorter than the 48-byte header")

    (
        magic,
        format_version,
        header_bytes,
        chunk_index,
        first_sample_index,
        sample_count,
        channel_count,
        flags,
        payload_bytes,
        payload_crc32,
        reserved,
    ) = _HEADER_STRUCT.unpack_from(blob, 0)

    if magic != MAGIC:
        raise ChunkCorrupt("bad_magic", "chunk magic is not SBDSCH0")
    if format_version != FORMAT_VERSION:
        raise ChunkCorrupt("bad_version", "format_version must be 0")
    if header_bytes != CHUNK_HEADER_BYTES:
        raise ChunkCorrupt("bad_header_length", "header_bytes must be 48")
    if flags != 0:
        raise ChunkCorrupt("bad_flags", "flags must be 0")
    if reserved != b"\x00\x00\x00\x00":
        raise ChunkCorrupt("bad_reserved", "reserved bytes must be 0")

    expected_payload = sample_count * channel_count * SAMPLE_STRIDE_BYTES
    if expected_payload > 0xFFFFFFFFFFFFFFFF or payload_bytes != expected_payload:
        raise ChunkCorrupt("length_mismatch", "payload_bytes does not match sample and channel counts")

    expected_total = CHUNK_HEADER_BYTES + expected_payload
    if len(blob) < expected_total:
        raise ChunkCorrupt("truncated", "chunk payload is truncated")
    if len(blob) != expected_total:
        raise ChunkCorrupt("length_mismatch", "chunk has trailing bytes")

    payload = blob[CHUNK_HEADER_BYTES:]
    actual_crc = crc32_iso_hdlc(payload)
    if actual_crc != payload_crc32:
        raise ChunkCorrupt("crc_mismatch", "payload CRC-32/ISO-HDLC does not match the header")

    samples = _decode_payload(payload, sample_count, channel_count)
    return DecodedChunk(
        chunk_index=chunk_index,
        first_sample_index=first_sample_index,
        channel_count=channel_count,
        payload_crc32=payload_crc32,
        samples=samples,
    )


def _channel_count(
    samples: Sequence[Sequence[tuple[float, int]]],
    channel_count: int | None,
) -> int:
    if samples:
        inferred = len(samples[0])
        if channel_count is not None and channel_count != inferred:
            raise ValueError("channel_count does not match samples")
        for sample in samples:
            if len(sample) != inferred:
                raise ValueError("every sample must contain the same channels")
        resolved = inferred
    else:
        if channel_count is None:
            raise ValueError("channel_count is required when the chunk has no samples")
        resolved = channel_count
    _require_uint("channel_count", resolved, 16)
    return resolved


def _encode_payload(
    samples: Sequence[Sequence[tuple[float, int]]],
    channel_count: int,
) -> bytes:
    parts: list[bytes] = []
    for sample in samples:
        if len(sample) != channel_count:
            raise ValueError("every sample must contain the same channels")
        for value, quality in sample:
            parts.append(_encode_sample(value, quality))
    return b"".join(parts)


def _encode_sample(value: float, quality: int) -> bytes:
    if isinstance(quality, bool) or not isinstance(quality, int) or quality not in _QUALITY_CODES:
        raise ValueError("quality code must be 0..4")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError("sample value must be a real number")
    raw = struct.pack("<f", float(value))
    if quality in _ZERO_VALUE_QUALITIES:
        if raw != _ZERO_F32:
            raise ValueError("MISSING and DECODE_ERROR values must be +0.0")
        return _ZERO_F32 + bytes((quality,))
    unpacked = struct.unpack("<f", raw)[0]
    if not math.isfinite(unpacked):
        raise ValueError("sample value must be a finite float32")
    return raw + bytes((quality,))


def _decode_payload(
    payload: bytes,
    sample_count: int,
    channel_count: int,
) -> tuple[tuple[tuple[float, int], ...], ...]:
    samples: list[tuple[tuple[float, int], ...]] = []
    offset = 0
    for _ in range(sample_count):
        channels: list[tuple[float, int]] = []
        for _ in range(channel_count):
            raw, quality = _SAMPLE_STRUCT.unpack_from(payload, offset)
            offset += SAMPLE_STRIDE_BYTES
            value_bits = payload[offset - SAMPLE_STRIDE_BYTES : offset - 1]
            if quality not in _QUALITY_CODES:
                raise ChunkCorrupt("illegal_quality", "quality code must be 0..4")
            if quality in _ZERO_VALUE_QUALITIES:
                if value_bits != _ZERO_F32:
                    raise ChunkCorrupt("illegal_value", "MISSING and DECODE_ERROR values must be +0.0")
            elif not math.isfinite(raw):
                raise ChunkCorrupt("illegal_value", "sample value must be a finite float32")
            channels.append((raw, quality))
        samples.append(tuple(channels))
    return tuple(samples)


def _require_uint(name: str, value: int, bits: int) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0 or value >= 1 << bits:
        raise ValueError(f"{name} is outside uint{bits}")
