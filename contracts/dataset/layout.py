"""MVP-0 multi_file chunk layout checks.

MVP-0 writes one file per chunk. ``relative_path`` is required and ``offset``
must be absent. ``byte_size`` and ``total_bytes`` include the 48-byte header.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

from contracts.dataset.binary_chunk import CHUNK_HEADER_BYTES, SAMPLE_STRIDE_BYTES


class LayoutRejected(Exception):
    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


@dataclass(frozen=True)
class MultiFileChunk:
    chunk_index: int
    sample_count: int
    channel_count: int
    byte_size: int
    first_sample_index: int
    payload_crc32: int
    relative_path: str | None = None
    offset: int | None = None


def expected_chunk_file_bytes(sample_count: int, channel_count: int) -> int:
    return CHUNK_HEADER_BYTES + sample_count * channel_count * SAMPLE_STRIDE_BYTES


def validate_mvp0_multi_file(chunks: Sequence[MultiFileChunk], *, total_bytes: int) -> None:
    """Check the §5.2 multi_file rules for one Dataset."""

    if isinstance(total_bytes, bool) or not isinstance(total_bytes, int) or total_bytes < 0:
        raise LayoutRejected("total_bytes")
    if not chunks:
        raise LayoutRejected("empty")

    running_total = 0
    next_sample_index = chunks[0].first_sample_index
    for expected_index, chunk in enumerate(chunks):
        if chunk.offset is not None:
            raise LayoutRejected("offset_forbidden")
        if not isinstance(chunk.relative_path, str) or chunk.relative_path == "":
            raise LayoutRejected("relative_path_required")
        if not _relative_chunk_path(chunk.relative_path):
            raise LayoutRejected("path_not_relative")
        if chunk.chunk_index != expected_index:
            raise LayoutRejected("chunk_index")
        if not _uint32(chunk.payload_crc32):
            raise LayoutRejected("crc_encoding")
        if not _uint64(chunk.first_sample_index) or chunk.first_sample_index != next_sample_index:
            raise LayoutRejected("sample_index")
        if (
            not _uint32(chunk.sample_count)
            or not _uint16(chunk.channel_count)
            or not _uint64(chunk.byte_size)
        ):
            raise LayoutRejected("byte_size")
        expected_size = expected_chunk_file_bytes(chunk.sample_count, chunk.channel_count)
        if chunk.byte_size != expected_size:
            raise LayoutRejected("byte_size")
        running_total += chunk.byte_size
        next_sample_index += chunk.sample_count

    if total_bytes != running_total:
        raise LayoutRejected("total_bytes")


def _relative_chunk_path(path: str) -> bool:
    if path.startswith("/") or "\\" in path:
        return False
    parts = path.split("/")
    return all(part not in ("", ".", "..") for part in parts)


def _uint16(value: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 0xFFFF


def _uint32(value: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 0xFFFFFFFF


def _uint64(value: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 0xFFFFFFFFFFFFFFFF
