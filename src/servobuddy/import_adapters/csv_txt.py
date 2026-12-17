"""CSV/TXT adapter: encoding, delimiter, quotes, comments (§7.11.1.0)."""

from __future__ import annotations

import csv
import io
from collections import Counter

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


def _trim_trailing_empty(row: list[str]) -> list[str]:
    """Drop trailing empty cells from ragged instrument exports (header ends with tab)."""
    end = len(row)
    while end > 0 and not str(row[end - 1]).strip():
        end -= 1
    return row[:end] if end else row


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
    # Instrument .txt headers often end with a trailing delimiter; keep data-row
    # empty cells (MISSING) intact and only trim the header width.
    header_candidate = _trim_trailing_empty(rows[0])
    rows[0] = header_candidate

    def _numeric(cell: str) -> bool:
        try:
            float(cell.replace(",", "."))
            return True
        except ValueError:
            return False

    header_non_numeric = sum(1 for cell in header_candidate if cell and not _numeric(cell))
    if len(rows) > 1:
        body_numeric = sum(1 for cell in rows[1] if cell and _numeric(cell))
        has_header = header_non_numeric > 0 or body_numeric >= max(1, len(header_candidate) // 2)
    else:
        has_header = header_non_numeric > 0
    return {
        "adapter_name": ADAPTER_CSV_TXT,
        "adapter_version": ADAPTER_VERSION,
        "format": "csv_txt",
        "filename": filename,
        "encoding": encoding,
        "delimiter": delimiter,
        "decimal": ".",
        "has_header_suggestion": has_header,
        "header_row_suggestion": 0 if has_header else None,
        "column_count": len(header_candidate),
        "preview_rows": rows[:MAX_PREVIEW_ROWS],
        "suggested_columns": [
            {"index": index, "name": (header_candidate[index].strip() or f"col_{index}")
             if has_header else f"col_{index}"}
            for index in range(len(header_candidate))
        ],
    }


def read_csv_txt_table(raw: bytes, probe: dict, mapping: dict) -> list[list[str]]:
    text, _ = _decode(raw)
    delimiter = mapping.get("delimiter") or probe["delimiter"]
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows = []
    for row in reader:
        if not row or all(not cell.strip() for cell in row):
            continue
        if row[0].lstrip().startswith("#"):
            continue
        rows.append([cell.strip() for cell in row])
    header_row = mapping.get("header_row")
    data_start = mapping.get("data_start_row")
    if data_start is None:
        data_start = (header_row + 1) if header_row is not None else 0
    if data_start < 0 or data_start > len(rows):
        raise ValueError("data_start_row out of range")
    return rows[data_start:]
