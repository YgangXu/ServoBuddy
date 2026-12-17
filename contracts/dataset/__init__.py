"""Dataset contract prototypes.

These modules check the MVP-0 Dataset rules in the master document.
They are not the Data Engine, Dataset service, or storage implementation.
"""

from contracts.dataset.binary_chunk import (
    CHUNK_HEADER_BYTES,
    CLOCK_UNCERTAIN,
    DECODE_ERROR,
    MISSING,
    SAMPLE_STRIDE_BYTES,
    SATURATED,
    VALID,
    ChunkCorrupt,
    DecodedChunk,
    crc32_iso_hdlc,
    decode_chunk,
    encode_chunk,
)
from contracts.dataset.layout import LayoutRejected, MultiFileChunk, validate_mvp0_multi_file
from contracts.dataset.profile import DatasetProfileUnsupported, UniformProfile, require_mvp0_uniform_profile

__all__ = [
    "CHUNK_HEADER_BYTES",
    "CLOCK_UNCERTAIN",
    "DECODE_ERROR",
    "MISSING",
    "SAMPLE_STRIDE_BYTES",
    "SATURATED",
    "VALID",
    "ChunkCorrupt",
    "DatasetProfileUnsupported",
    "DecodedChunk",
    "LayoutRejected",
    "MultiFileChunk",
    "UniformProfile",
    "crc32_iso_hdlc",
    "decode_chunk",
    "encode_chunk",
    "require_mvp0_uniform_profile",
    "validate_mvp0_multi_file",
]
