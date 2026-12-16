"""File adapters for A0 import (CSV/TXT/XLSX)."""

from .csv_txt import ADAPTER_CSV_TXT, ADAPTER_VERSION, probe_csv_txt, read_csv_txt_table
from .xlsx import ADAPTER_XLSX
from .xlsx import ADAPTER_VERSION as XLSX_ADAPTER_VERSION
from .xlsx import probe_xlsx, read_xlsx_table

assert ADAPTER_VERSION == XLSX_ADAPTER_VERSION

__all__ = [
    "ADAPTER_CSV_TXT",
    "ADAPTER_XLSX",
    "ADAPTER_VERSION",
    "probe_csv_txt",
    "probe_xlsx",
    "read_csv_txt_table",
    "read_xlsx_table",
    "probe_file",
    "read_table",
]


def probe_file(path, *, filename=None):
    name = (filename or path.name).lower()
    raw = path.read_bytes()
    if name.endswith(".xlsx"):
        return probe_xlsx(raw, filename=name)
    if name.endswith((".csv", ".txt", ".tsv")):
        return probe_csv_txt(raw, filename=name)
    if raw[:2] == b"PK":
        try:
            return probe_xlsx(raw, filename=name or "book.xlsx")
        except ValueError:
            pass
    try:
        return probe_csv_txt(raw, filename=name or "table.csv")
    except ValueError as exc:
        raise ValueError(f"Unsupported or unrecognized import format: {exc}") from exc


def read_table(path, probe, mapping):
    raw = path.read_bytes()
    adapter = probe["adapter_name"]
    if adapter == ADAPTER_XLSX:
        return read_xlsx_table(raw, mapping)
    if adapter == ADAPTER_CSV_TXT:
        return read_csv_txt_table(raw, probe, mapping)
    raise ValueError(f"Unsupported adapter: {adapter}")
