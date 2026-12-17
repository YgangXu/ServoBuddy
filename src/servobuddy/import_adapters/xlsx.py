"""Minimal XLSX reader: cached cell values only, no formula execution."""

from __future__ import annotations

import re
import zipfile
from io import BytesIO
from xml.etree import ElementTree as ET

from ..import_layout import column_specs, orient_grid, slice_data, suggest_region

ADAPTER_XLSX = "xlsx"
ADAPTER_VERSION = "0.1.0"
_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_REL_NS = {"r": "http://schemas.openxmlformats.org/package/2006/relationships"}
MAX_PREVIEW_ROWS = 32
MAX_ROWS = 1_000_000
MAX_COLS = 256


def _col_row(cell_ref: str) -> tuple[int, int]:
    match = re.fullmatch(r"([A-Z]+)([0-9]+)", cell_ref.upper())
    if not match:
        raise ValueError(f"Invalid cell reference: {cell_ref}")
    col = 0
    for char in match.group(1):
        col = col * 26 + (ord(char) - 64)
    return col - 1, int(match.group(2)) - 1


def _shared_strings(archive: zipfile.ZipFile) -> list[str]:
    try:
        root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    except KeyError:
        return []
    strings = []
    for item in root.findall("m:si", _NS):
        texts = [node.text or "" for node in item.iterfind(".//m:t", _NS)]
        strings.append("".join(texts))
    return strings


def _sheet_paths(archive: zipfile.ZipFile) -> list[tuple[str, str]]:
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    rel_map = {
        rel.attrib["Id"]: rel.attrib["Target"]
        for rel in rels.findall("r:Relationship", _REL_NS)
    }
    sheets = []
    for sheet in workbook.findall("m:sheets/m:sheet", _NS):
        name = sheet.attrib.get("name", "Sheet")
        rel_id = sheet.attrib.get(
            "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
        )
        target = rel_map[rel_id]
        path = target if target.startswith("xl/") else f"xl/{target.lstrip('/')}"
        sheets.append((name, path))
    return sheets


def _sheet_matrix(archive: zipfile.ZipFile, sheet_path: str, shared: list[str], *, limit_rows=None):
    root = ET.fromstring(archive.read(sheet_path))
    rows: dict[int, dict[int, str]] = {}
    max_col = -1
    max_row = -1
    for cell in root.findall(".//m:sheetData/m:row/m:c", _NS):
        ref = cell.attrib.get("r")
        if not ref:
            continue
        col, row = _col_row(ref)
        if col >= MAX_COLS or row >= MAX_ROWS:
            raise ValueError("XLSX exceeds column/row import limits")
        if limit_rows is not None and row >= limit_rows:
            continue
        cell_type = cell.attrib.get("t")
        value_node = cell.find("m:v", _NS)
        if value_node is None or value_node.text is None:
            # Missing cached formula value — leave empty (do not evaluate).
            text = ""
        elif cell_type == "s":
            text = shared[int(value_node.text)]
        elif cell_type == "b":
            text = "1" if value_node.text == "1" else "0"
        else:
            text = value_node.text
        rows.setdefault(row, {})[col] = text
        max_col = max(max_col, col)
        max_row = max(max_row, row)
    if max_row < 0:
        return []
    width = max_col + 1
    matrix = []
    for row_index in range(max_row + 1):
        row = rows.get(row_index, {})
        matrix.append([row.get(col, "") for col in range(width)])
    return matrix


def probe_xlsx(raw: bytes, *, filename: str = "book.xlsx") -> dict:
    if len(raw) > 64 * 1024 * 1024:
        raise ValueError("XLSX exceeds 64 MiB import limit")
    try:
        archive = zipfile.ZipFile(BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise ValueError("Not a valid XLSX package") from exc
    # Zip Slip: reject absolute / parent paths in members.
    for info in archive.infolist():
        name = info.filename.replace("\\", "/")
        if name.startswith("/") or name.startswith("../") or "/../" in name:
            raise ValueError("XLSX contains unsafe path entries")
        if info.file_size > 32 * 1024 * 1024:
            raise ValueError("XLSX member exceeds size limit")
    sheets = _sheet_paths(archive)
    if not sheets:
        raise ValueError("XLSX has no sheets")
    shared = _shared_strings(archive)
    first_name, first_path = sheets[0]
    preview = _sheet_matrix(archive, first_path, shared, limit_rows=MAX_PREVIEW_ROWS + 4)
    if not preview:
        raise ValueError("XLSX sheet is empty")
    header_row, data_start = suggest_region(preview)
    specs = column_specs(preview, header_row)
    return {
        "adapter_name": ADAPTER_XLSX,
        "adapter_version": ADAPTER_VERSION,
        "format": "xlsx",
        "filename": filename,
        "sheets": [{"name": name, "path": path} for name, path in sheets],
        "sheet_suggestion": first_name,
        "has_header_suggestion": header_row is not None,
        "header_row_suggestion": header_row,
        "data_start_suggestion": data_start,
        "column_count": len(specs),
        "preview_rows": preview[:MAX_PREVIEW_ROWS],
        "suggested_columns": specs,
        "merged_cells_note": "Merged cells are not expanded; empty cached formula values stay empty",
    }


def read_xlsx_grid(raw: bytes, mapping: dict) -> list[list[str]]:
    archive = zipfile.ZipFile(BytesIO(raw))
    for info in archive.infolist():
        name = info.filename.replace("\\", "/")
        if name.startswith("/") or "/../" in name or name.startswith("../"):
            raise ValueError("XLSX contains unsafe path entries")
    sheets = _sheet_paths(archive)
    sheet_name = mapping.get("sheet") or sheets[0][0]
    path = next((path for name, path in sheets if name == sheet_name), None)
    if path is None:
        raise ValueError(f"Sheet not found: {sheet_name}")
    shared = _shared_strings(archive)
    return _sheet_matrix(archive, path, shared)


def read_xlsx_table(raw: bytes, mapping: dict) -> list[list[str]]:
    oriented = orient_grid(read_xlsx_grid(raw, mapping), str(mapping.get("orientation") or "columns"))
    return slice_data(oriented, mapping)
