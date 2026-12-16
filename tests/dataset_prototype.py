"""Offline publication fixture sharing the Dataset wire contract."""

import os
import sys
from pathlib import Path

import rfc8785

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.dataset_contract import (
    HEADER, contained_file as _contained_file, decode_chunk, encode_chunk,
    manifest_hash, require_uniform, validate_complete, validate_manifest,
)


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
