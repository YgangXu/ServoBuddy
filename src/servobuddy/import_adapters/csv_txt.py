"""CSV/TXT adapter: encoding, delimiter, quotes, comments (§7.11.1.0)."""

from __future__ import annotations

import csv
import io
from collections import Counter

from ..import_layout import column_specs, orient_grid, slice_data, suggest_region

ADAPTER_CSV_TXT = "csv_txt"
ADAPTER_VERSION = "0.1.0"

_ENCODINGS = ("utf-8-sig", "utf-8", "gb18030", "latin-1")
_DELIMITERS = (",", "\t", ";", "|")
MAX_PREVIEW_ROWS = 32
MAX_PROBE_BYTES = 256 * 1024


def _decode(raw: bytes) -> tuple[str, str]:
    for encoding in _ENCODINGS:
        try:
            return raw.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace"), "utf-8-replace"


def _sniff_delimiter(sample: str, *, filename: str = "") -> str:
    if filename.endswith(".tsv"):
        return "\t"
    counts = Counter()
    for line in sample.splitlines()[:20]:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        for delimiter in _DELIMITERS:
            counts[delimiter] += line.count(delimiter)
    # Prefer tab when the sample looks like TSV (common for instrument .txt exports).
    if counts.get("\t", 0) and counts["\t"] >= counts.get(",", 0) and counts["\t"] >= counts.get(";", 0):
        return "\t"
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters="".join(_DELIMITERS))
        if dialect.delimiter in _DELIMITERS:
            return dialect.delimiter
    except csv.Error:
        pass
    if counts:
        return counts.most_common(1)[0][0]
    return ","


def probe_csv_txt(raw: bytes, *, filename: str = "table.csv") -> dict:
    if len(raw) > 64 * 1024 * 1024:
        raise ValueError("CSV/TXT exceeds 64 MiB import limit")
    text, encoding = _decode(raw[:MAX_PROBE_BYTES] if len(raw) > MAX_PROBE_BYTES else raw)
    lower_name = filename.lower()
    delimiter = _sniff_delimiter(text, filename=lower_name)
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows = []
    for row in reader:
        if not row or all(not cell.strip() for cell in row):
            continue
        if row[0].lstrip().startswith("#"):
            continue
        rows.append(row)
        if len(rows) >= MAX_PREVIEW_ROWS + 4:
            break
    if not rows:
        raise ValueError("CSV/TXT has no data rows")
    header_row, data_start = suggest_region(rows)
    specs = column_specs(rows, header_row)
    return {
        "adapter_name": ADAPTER_CSV_TXT,
        "adapter_version": ADAPTER_VERSION,
        "format": "csv_txt",
        "filename": filename,
        "encoding": encoding,
        "delimiter": delimiter,
        "decimal": ".",
        "has_header_suggestion": header_row is not None,
        "header_row_suggestion": header_row,
        "data_start_suggestion": data_start,
        "column_count": len(specs),
        "preview_rows": rows[:MAX_PREVIEW_ROWS],
        "suggested_columns": specs,
    }


def read_csv_txt_grid(raw: bytes, probe: dict) -> list[list[str]]:
    text, _ = _decode(raw)
    delimiter = probe["delimiter"]
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows = []
    for row in reader:
        if not row or all(not cell.strip() for cell in row):
            continue
        if row[0].lstrip().startswith("#"):
            continue
        rows.append([cell.strip() for cell in row])
    if not rows:
        raise ValueError("CSV/TXT has no data rows")
    return rows


def read_csv_txt_table(raw: bytes, probe: dict, mapping: dict) -> list[list[str]]:
    grid = read_csv_txt_grid(raw, {**probe, "delimiter": mapping.get("delimiter") or probe["delimiter"]})
    oriented = orient_grid(grid, str(mapping.get("orientation") or "columns"))
    return slice_data(oriented, mapping)
