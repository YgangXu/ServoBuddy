"""Shared row/column layout for the import wizard.

Orientation, header row and data start are applied after an adapter has
produced a rectangular grid of strings. Adapters do not guess past this point.
"""

from __future__ import annotations

import re

_TIME_UNITS = {
    "s": "s",
    "ms": "ms",
    "us": "us",
    "ns": "ns",
    "秒": "s",
    "毫秒": "ms",
    "微秒": "us",
    "纳秒": "ns",
}
_PAREN_UNIT = re.compile(r"^(?P<name>.*?)\s*[\(（](?P<unit>[^)）]+)[\)）]\s*$")
_SUFFIX_UNIT = re.compile(r"^(?P<name>.*?)(?:_|\s)?(?P<unit>ms|us|ns|μs|µs)$", re.IGNORECASE)


def alias_time_unit(token: str) -> str | None:
    key = str(token or "").strip().lower().replace("μ", "u").replace("µ", "u")
    return _TIME_UNITS.get(key)


def _numeric_cell(cell: str) -> bool:
    text = str(cell).strip().replace(",", ".")
    if not text:
        return False
    try:
        float(text)
    except ValueError:
        return False
    return True


def _mostly_numeric(row: list[str]) -> bool:
    cells = [str(cell).strip() for cell in row if str(cell).strip()]
    if not cells:
        return False
    numeric = sum(1 for cell in cells if _numeric_cell(cell))
    return numeric >= max(1, (len(cells) * 3) // 5)


def suggest_region(rows: list[list[str]]) -> tuple[int | None, int]:
    """Return (header_row, data_start_row).

    The header is the row immediately before the first mostly-numeric row.
    A numeric first row means there is no header.
    """
    for index, row in enumerate(rows[:40]):
        if not _mostly_numeric(row):
            continue
        if index == 0:
            return None, 0
        return index - 1, index
    if len(rows) > 1:
        return 0, 1
    return None, 0


def orient_grid(rows: list[list[str]], orientation: str) -> list[list[str]]:
    grid = [["" if cell is None else str(cell) for cell in row] for row in rows]
    if orientation != "rows":
        return grid
    width = max((len(row) for row in grid), default=0)
    if not grid or width == 0:
        return []
    return [[row[col] if col < len(row) else "" for row in grid] for col in range(width)]


def slice_data(grid: list[list[str]], mapping: dict) -> list[list[str]]:
    start = mapping.get("data_start_row")
    header = mapping.get("header_row")
    if start is None:
        start = (int(header) + 1) if header is not None else 0
    start = int(start)
    if start < 0 or start > len(grid):
        raise ValueError("data_start_row out of range")
    return grid[start:]


def looks_like_time_name(name: str) -> bool:
    text = str(name or "").strip().lower()
    token = "".join(ch for ch in text.split("(", 1)[0] if ch.isalnum() or "\u4e00" <= ch <= "\u9fff")
    if token in {"t", "time", "timestamp", "times", "sec", "seconds", "时间", "时间戳", "时刻", "tms", "tus", "tns"}:
        return True
    if any(part in token for part in ("time", "timestamp", "时间", "时间戳", "时刻")):
        return True
    return text.startswith("t_") or text.startswith("time")


def split_name_unit(cell: str) -> tuple[str, str]:
    """Pull a unit out of 'current(A)' or 't_ms' without guessing a dimension."""
    text = str(cell or "").strip()
    if not text:
        return "", "1"
    paren = _PAREN_UNIT.fullmatch(text)
    if paren and paren.group("name").strip():
        unit = alias_time_unit(paren.group("unit")) or paren.group("unit").strip()
        return paren.group("name").strip(), unit or "1"
    if looks_like_time_name(text):
        suffix = _SUFFIX_UNIT.fullmatch(text)
        if suffix and suffix.group("name").strip():
            unit = alias_time_unit(suffix.group("unit"))
            if unit:
                return suffix.group("name").strip(" _"), unit
    return text, "1"


def trim_trailing_empty(row: list[str]) -> list[str]:
    end = len(row)
    while end > 0 and not str(row[end - 1]).strip():
        end -= 1
    return row[:end] if end else row


def column_specs(grid: list[list[str]], header_row: int | None) -> list[dict]:
    if not grid:
        return []
    if header_row is None:
        width = len(grid[0])
        return [
            {"index": index, "name": f"col_{index}", "channel_name": f"col_{index}", "unit": "1"}
            for index in range(width)
        ]
    if header_row < 0 or header_row >= len(grid):
        raise ValueError("header_row out of range")
    header = trim_trailing_empty(grid[header_row])
    specs = []
    for index, cell in enumerate(header):
        raw = str(cell).strip()
        name, unit = split_name_unit(raw)
        specs.append({
            "index": index,
            "name": raw or f"col_{index}",
            "channel_name": name or f"col_{index}",
            "unit": unit,
        })
    return specs


def resolve_region(grid: list[list[str]], mapping: dict) -> dict:
    """Fill a missing header/data start from the oriented grid. Keep explicit values."""
    resolved = dict(mapping)
    header = resolved.get("header_row")
    start = resolved.get("data_start_row")
    if header == "":
        header = None
        resolved["header_row"] = None
    if start in ("",):
        start = None
    if header is None and start is None:
        suggested_header, suggested_start = suggest_region(grid)
        resolved["header_row"] = suggested_header
        resolved["data_start_row"] = suggested_start
    elif start is None:
        resolved["data_start_row"] = (int(header) + 1) if header is not None else 0
    return resolved
