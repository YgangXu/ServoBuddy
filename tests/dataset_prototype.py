"""Offline Dataset gate prototype. No application or recorder integration."""

from datetime import datetime

import hashlib
import json
import math
import os
import re
import struct
import zlib
from pathlib import Path
from stat import S_ISREG

import rfc8785
from jsonschema import Draft202012Validator, FormatChecker


HEADER = struct.Struct("<8sHHIQIHHQI4s")
SAMPLE = struct.Struct("<fB")
MAGIC = b"SBDSCH0\0"
SCHEMA_PATH = Path(__file__).resolve().parents[1] / "contracts/dataset-minimal.schema.json"


def require_uniform(rates_hz, clock_domains, regular):
    if (
        not regular
        or not rates_hz
        or len(rates_hz) != len(clock_domains)
        or len(set(rates_hz)) != 1
        or not math.isfinite(rates_hz[0])
        or rates_hz[0] <= 0
        or len(set(clock_domains)) != 1
    ):
        raise ValueError("DATASET_PROFILE_UNSUPPORTED")


def validate_sample(value, quality):
    if type(quality) is not int or quality not in range(5) or not math.isfinite(value):
        raise ValueError("Invalid sample")
    if quality in (1, 3) and value != 0.0:
        raise ValueError("Missing and decode-error samples must contain zero")


def encode_chunk(index, first, rows):
    channels = len(rows[0]) if rows else 0
    if not channels or any(len(row) != channels for row in rows):
        raise ValueError("Chunk rows must have the same nonzero channel count")
    payload = bytearray()
    for row in rows:
        for value, quality in row:
            validate_sample(value, quality)
            payload.extend(SAMPLE.pack(value, quality))
    if not 0 <= first <= 2**64 - len(rows):
        raise ValueError("Sample index range exceeds uint64")
    return HEADER.pack(
        MAGIC, 0, HEADER.size, index, first, len(rows), channels, 0,
        len(payload), zlib.crc32(payload), bytes(4),
    ) + payload


def decode_chunk(chunk):
    if len(chunk) < HEADER.size:
        raise ValueError("Truncated header")
    magic, version, size, index, first, count, channels, flags, length, crc, reserved = (
        HEADER.unpack_from(chunk)
    )
    if (magic, version, size, flags, reserved) != (MAGIC, 0, HEADER.size, 0, bytes(4)):
        raise ValueError("Invalid header")
    payload = memoryview(chunk)[HEADER.size:]
    if not count or not channels or length != count * channels * SAMPLE.size or len(payload) != length:
        raise ValueError("Invalid payload length")
    if first + count > 2**64:
        raise ValueError("Sample index range exceeds uint64")
    if zlib.crc32(payload) != crc:
        raise ValueError("Invalid payload CRC")
    samples = list(SAMPLE.iter_unpack(payload))
    for value, quality in samples:
        validate_sample(value, quality)
    return index, first, count, channels, crc, samples


def manifest_hash(manifest):
    hash_input = dict(manifest)
    hash_input["manifest_hash"] = {"algorithm": manifest["manifest_hash"]["algorithm"]}
    try:
        canonical = rfc8785.dumps(hash_input)
    except rfc8785.IntegerDomainError as exc:
        raise ValueError("Manifest integer exceeds JCS safe range") from exc
    return hashlib.sha256(canonical).hexdigest()


def _contained_file(directory, relative):
    parts = relative.split("/")
    if any(not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) for part in parts):
        raise ValueError("Invalid relative Chunk path")
    path = directory
    for part in parts:
        path = path / part
        if path.is_symlink() or path.is_junction():
            raise ValueError("Linked Dataset path")
    if not path.resolve().is_relative_to(directory.resolve()) or not S_ISREG(path.stat().st_mode):
        raise ValueError("Unsafe Dataset file")
    return path


def validate_manifest(manifest):
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(manifest)
    if datetime.fromisoformat(manifest["finalized_at"]) < datetime.fromisoformat(manifest["created_at"]):
        raise ValueError("Manifest finalized before creation")
    period = manifest["time_base"]["period_ns"]
    rate = manifest["sampling"]["rate_hz"]
    if not math.isfinite(rate) or not math.isclose(rate, 1_000_000_000 / period, rel_tol=1e-12):
        raise ValueError("DATASET_PROFILE_UNSUPPORTED: sampling rate and period disagree")
    integrity = manifest["integrity"]
    event_counts = {"OUT_OF_ORDER": 0, "DUPLICATE": 0, "SOURCE_RESTARTED": 0}
    for event in integrity["integrity_events"]:
        event_counts[event["event_type"]] += event["count"]
    for event_type, field in (
        ("OUT_OF_ORDER", "sequence_error_count"),
        ("DUPLICATE", "duplicate_sample_count"),
        ("SOURCE_RESTARTED", "source_restart_count"),
    ):
        if event_counts[event_type] != integrity[field]:
            raise ValueError("Integrity event counters disagree")
    if integrity["status"] != "corrupt":
        chunks = manifest["chunks"]
        totals = (
            len(chunks), sum(chunk["sample_count"] for chunk in chunks),
            sum(chunk["byte_size"] for chunk in chunks),
        )
        if totals != (integrity["total_chunk_count"], integrity["total_sample_count"], integrity["total_bytes"]):
            raise ValueError("Manifest totals mismatch")
        for channel in manifest["channels"]:
            quality_total = sum(channel[field] for field in (
                "missing_count", "saturated_count", "decode_error_count", "clock_uncertain_count",
            ))
            if channel["sample_count"] != totals[1] or quality_total > totals[1]:
                raise ValueError("Channel counts mismatch")
    if manifest["manifest_hash"]["value"] != manifest_hash(manifest):
        raise ValueError("Manifest hash mismatch")


def validate_complete(manifest, directory, *, max_chunk_bytes=8 * 1024 * 1024):
    validate_manifest(manifest)
    if manifest["integrity"]["status"] != "complete":
        raise ValueError("Manifest is not complete")
    if directory.is_symlink() or directory.is_junction():
        raise ValueError("Linked Dataset directory")

    channels = manifest["channels"]
    if [channel["layout_index"] for channel in channels] != list(range(len(channels))):
        raise ValueError("Invalid channel order")
    if len({channel["channel_id"] for channel in channels}) != len(channels):
        raise ValueError("Duplicate channel")
    counts = [[0] * 5 for _ in channels]
    paths = set()
    first_sample_index = manifest["chunks"][0]["first_sample_index"]
    total_samples = total_bytes = 0
    for index, entry in enumerate(manifest["chunks"]):
        path = _contained_file(directory, entry["relative_path"])
        if path in paths:
            raise ValueError("Duplicate Chunk path")
        paths.add(path)
        with path.open("rb") as file:
            chunk = file.read(max_chunk_bytes + 1)
        if len(chunk) > max_chunk_bytes:
            raise ValueError("Chunk exceeds fixture read limit")
        actual_index, first, count, width, crc, samples = decode_chunk(chunk)
        expected_first = first_sample_index + total_samples
        if (actual_index, first, count, width, crc, len(chunk)) != (
            index, expected_first, entry["sample_count"], len(channels),
            entry["payload_crc32"], entry["byte_size"],
        ) or (entry["chunk_index"], entry["first_sample_index"]) != (index, expected_first):
            raise ValueError("Chunk metadata mismatch")
        for position, (_, quality) in enumerate(samples):
            counts[position % width][quality] += 1
        total_samples += count
        total_bytes += len(chunk)
    integrity = manifest["integrity"]
    if (total_samples, total_bytes, len(paths)) != (
        integrity["total_sample_count"], integrity["total_bytes"], integrity["total_chunk_count"],
    ):
        raise ValueError("Manifest totals mismatch")
    quality_fields = ("missing_count", "saturated_count", "decode_error_count", "clock_uncertain_count")
    for channel, quality_counts in zip(channels, counts, strict=True):
        if channel["sample_count"] != total_samples or [
            channel[field] for field in quality_fields
        ] != quality_counts[1:]:
            raise ValueError("Channel counts mismatch")


def finalize_fixture(
    manifest, staging, destination, commit_metadata, *,
    workspace=None, recording_bounds=None, checkpoint=lambda phase: None,
):
    """Exercise the rename/metadata boundary in a disposable test directory."""
    root = (workspace if workspace is not None else staging.parent).resolve(strict=True)
    if staging.parent.resolve() != root or destination.parent.resolve() != root or staging == destination:
        raise ValueError("Dataset paths must be distinct Workspace children")
    validate_complete(manifest, staging)
    registered = {entry["relative_path"] for entry in manifest["chunks"]}
    actual = set()
    for path in staging.rglob("*"):
        if path.is_symlink() or path.is_junction():
            raise ValueError("Linked staging entry")
        if not path.is_dir():
            actual.add(path.relative_to(staging).as_posix())
    if actual != registered:
        raise ValueError("Unexpected staging files")
    if recording_bounds is not None:
        first = manifest["chunks"][0]["first_sample_index"]
        if (first, first + manifest["integrity"]["total_sample_count"]) != recording_bounds:
            raise ValueError("Persisted samples do not cover recording bounds")
    if os.path.lexists(destination) or staging.parent.resolve() != destination.parent.resolve():
        raise ValueError("Expected a fresh destination beside staging")
    for entry in manifest["chunks"]:
        with _contained_file(staging, entry["relative_path"]).open("r+b") as file:
            checkpoint("chunk_sync")
            os.fsync(file.fileno())
    checkpoint("manifest_write")
    with (staging / "manifest.json").open("xb") as file:
        file.write(rfc8785.dumps(manifest))
        checkpoint("manifest_flush")
        file.flush()
        os.fsync(file.fileno())
    if os.name == "posix":
        directories = {staging}
        for entry in manifest["chunks"]:
            directory = (staging / entry["relative_path"]).parent
            while directory != staging:
                directories.add(directory)
                directory = directory.parent
        for directory in sorted(directories, key=lambda path: len(path.parts), reverse=True):
            _sync_directory(directory)
    checkpoint("rename")
    staging.rename(destination)
    if os.name == "posix":
        _sync_directory(destination.parent)
    commit_metadata(manifest)


def _sync_directory(directory):
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
