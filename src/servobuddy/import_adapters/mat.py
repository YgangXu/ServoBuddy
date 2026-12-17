"""MAT v4/v5/v7 adapter. v7.3 (HDF5) is rejected. No scripts are executed."""

from __future__ import annotations

from io import BytesIO

import numpy as np
from scipy.io import loadmat

from ..import_layout import looks_like_time_name, suggest_region

ADAPTER_MAT = "mat"
ADAPTER_VERSION = "0.1.0"
MAX_COLUMNS = 256


def _is_numeric(value) -> bool:
    return isinstance(value, np.ndarray) and np.issubdtype(value.dtype, np.number)


def _columns_from_array(name: str, value: np.ndarray) -> list[tuple[str, np.ndarray]]:
    array = np.squeeze(value)
    if array.ndim == 0:
        return []
    if array.ndim == 1:
        return [(name, array.astype(np.float64, copy=False))]
    if array.ndim != 2:
        return []
    rows, cols = array.shape
    if cols == 1:
        return [(name, array[:, 0])]
    if rows == 1:
        return [(name, array[0, :])]
    if cols > MAX_COLUMNS:
        raise ValueError(f"MAT variable {name} has {cols} columns; limit is {MAX_COLUMNS}")
    return [(f"{name}_{index}" if cols > 1 else name, array[:, index]) for index in range(cols)]


def _load(raw: bytes) -> dict:
    if len(raw) > 64 * 1024 * 1024:
        raise ValueError("MAT exceeds 64 MiB import limit")
    if raw.startswith(b"\x89HDF"):
        raise ValueError("MAT v7.3 (HDF5) is not supported; save as v7 or earlier")
    try:
        loaded = loadmat(BytesIO(raw), squeeze_me=False, struct_as_record=False, appendmat=False)
    except NotImplementedError as exc:
        raise ValueError("MAT v7.3 (HDF5) is not supported; save as v7 or earlier") from exc
    except Exception as exc:
        raise ValueError(f"Not a readable MAT file: {exc}") from exc
    return loaded


def matrix_from_mat(raw: bytes) -> tuple[list[str], list[list[str]], list[str]]:
    loaded = _load(raw)
    columns: list[tuple[str, np.ndarray]] = []
    skipped: list[str] = []
    for key, value in loaded.items():
        if key.startswith("__"):
            continue
        if not _is_numeric(value):
            skipped.append(str(key))
            continue
        extracted = _columns_from_array(str(key), value)
        if not extracted:
            skipped.append(str(key))
            continue
        columns.extend(extracted)
    if not columns:
        raise ValueError("MAT file has no numeric vector or matrix")
    length = max(len(values) for _name, values in columns)
    usable = [(name, values) for name, values in columns if len(values) == length]
    usable.sort(key=lambda item: (0 if looks_like_time_name(item[0]) else 1, item[0]))
    for name, values in columns:
        if len(values) != length:
            skipped.append(f"{name} length {len(values)}")
    if len(usable) < 1:
        raise ValueError("MAT numeric variables do not share a sample count")
    names = [name for name, _values in usable]
    rows = [
        [_format_cell(float(values[index])) for _name, values in usable]
        for index in range(length)
    ]
    return names, rows, skipped


def _format_cell(number: float) -> str:
    if not np.isfinite(number):
        return "Inf" if number > 0 else "-Inf"
    return format(number, ".12g")


def probe_mat(raw: bytes, *, filename: str = "data.mat") -> dict:
    names, rows, skipped = matrix_from_mat(raw)
    grid = [names, *rows]
    header, start = suggest_region(grid)
    return {
        "adapter_name": ADAPTER_MAT,
        "adapter_version": ADAPTER_VERSION,
        "format": "mat",
        "filename": filename,
        "has_header_suggestion": header is not None,
        "header_row_suggestion": header,
        "data_start_suggestion": start,
        "column_count": len(names),
        "preview_rows": grid[:32],
        "suggested_columns": [
            {"index": index, "name": name, "unit": "1"}
            for index, name in enumerate(names)
        ],
        "time_column_candidates": [index for index, name in enumerate(names) if looks_like_time_name(name)],
        "skipped_variables": skipped,
        "mat_note": "MAT v7.3/HDF5 is not read. Variables with a different length are skipped.",
    }


def read_mat_grid(raw: bytes) -> list[list[str]]:
    names, rows, _skipped = matrix_from_mat(raw)
    return [names, *rows]
