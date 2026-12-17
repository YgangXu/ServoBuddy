"""A0 import tests: SB-M0-IMP-001..008 (CSV/TXT/XLSX first knife)."""

from __future__ import annotations

import io
import json
import struct
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from uuid import uuid4
from xml.etree.ElementTree import Element, SubElement, tostring

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.analysis_job import AnalysisJobs
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.dataset_export import export_csv_sidecar, mapping_from_sidecar
from servobuddy.errors import AppError
from servobuddy.import_adapters import probe_csv_txt, probe_xlsx
from servobuddy.import_normalize import declared_rate_timebase, evaluate_timebase, parse_cell, time_cell_to_ns


def _xlsx_bytes(rows, sheet_name="Sheet1"):
    """Build a minimal XLSX with shared strings / inline numbers (cached values)."""
    shared = []
    sheet_rows = Element("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheetData")
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    for r_index, row in enumerate(rows, start=1):
        row_el = SubElement(sheet_rows, f"{{{ns}}}row", {"r": str(r_index)})
        for c_index, value in enumerate(row):
            col = chr(ord("A") + c_index)
            ref = f"{col}{r_index}"
            cell = SubElement(row_el, f"{{{ns}}}c", {"r": ref})
            v = SubElement(cell, f"{{{ns}}}v")
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                v.text = str(value)
            else:
                cell.set("t", "s")
                v.text = str(len(shared))
                shared.append(str(value))
    workbook = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="{sheet_name}" sheetId="1" r:id="rId1"/></sheets>
</workbook>"""
    rels = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
    Target="xl/workbook.xml"/>
</Relationships>"""
    wb_rels = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"
    Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings"
    Target="sharedStrings.xml"/>
</Relationships>"""
    sst = Element(f"{{{ns}}}sst", {"count": str(len(shared)), "uniqueCount": str(len(shared))})
    for text in shared:
        si = SubElement(sst, f"{{{ns}}}si")
        t = SubElement(si, f"{{{ns}}}t")
        t.text = text
    sheet_xml = Element(f"{{{ns}}}worksheet")
    sheet_xml.append(sheet_rows)
    content_types = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml"
    ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml"
    ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml"
    ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>"""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", rels)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        archive.writestr("xl/worksheets/sheet1.xml", tostring(sheet_xml, encoding="unicode"))
        archive.writestr("xl/sharedStrings.xml", tostring(sst, encoding="unicode"))
    return buffer.getvalue()


class A0ImportTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.workbench = AnalysisWorkbench(self.store)
        self.project_id = str(uuid4())
        self.jobs = AnalysisJobs(self.workbench, self.project_id)
        self.addCleanup(self.jobs.close)
        self.imports = self.jobs.imports

    def wait(self, task_id):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            task = self.jobs.get_task(task_id)
            if task["status"] in ("succeeded", "failed", "cancelled"):
                return task
            time.sleep(0.02)
        self.fail(f"task did not finish: {self.jobs.get_task(task_id)}")

    def mapping_uniform(self, *, time_unit="s"):
        return {
            "header_row": 0,
            "data_start_row": 1,
            "time_column": 0,
            "time_unit": time_unit,
            "time_mode": "relative",
            "channels": [
                {"column": 1, "name": "current", "unit": "A", "source_unit": "A"},
                {"column": 2, "name": "voltage", "unit": "V", "source_unit": "V"},
            ],
        }

    def test_sb_m0_imp_001_probe_csv_txt_xlsx_and_reject_mat(self):
        csv_raw = b"t,current,voltage\n0,1.0,2.0\n0.001,1.1,2.1\n"
        probe = probe_csv_txt(csv_raw, filename="demo.csv")
        self.assertEqual(probe["adapter_name"], "csv_txt")
        self.assertEqual(probe["delimiter"], ",")
        self.assertTrue(probe["has_header_suggestion"])

        xlsx_raw = _xlsx_bytes([
            ["t", "current", "voltage"],
            [0, 1.0, 2.0],
            [0.001, 1.1, 2.1],
        ])
        xprobe = probe_xlsx(xlsx_raw, filename="demo.xlsx")
        self.assertEqual(xprobe["adapter_name"], "xlsx")
        self.assertEqual(xprobe["sheets"][0]["name"], "Sheet1")

        source = self.imports.register_source(filename="legacy.mat", content=b"MATLAB")
        with self.assertRaises(AppError) as raised:
            self.imports.probe(source["source_id"])
        self.assertEqual(raised.exception.code, "IMPORT_PROBE_FAILED")

    def test_sb_m0_imp_001b_tab_delimited_txt_with_trailing_header_tab(self):
        # Instrument .txt exports are often TSV; header may end with a trailing tab.
        raw = (
            "序号\t时间戳(s)\tDA输出\t角位置给定\t角位置反馈\t\n"
            "0\t0.0000000\t-0.03683804\t358.05733468\t358.02724600\n"
            "1\t0.0000996\t-0.03732151\t358.05703633\t358.02690536\n"
        ).encode("utf-8")
        probe = probe_csv_txt(raw, filename="81306.txt")
        self.assertEqual(probe["delimiter"], "\t")
        self.assertEqual(probe["column_count"], 5)
        self.assertEqual(
            [column["name"] for column in probe["suggested_columns"]],
            ["序号", "时间戳(s)", "DA输出", "角位置给定", "角位置反馈"],
        )

        source = self.imports.register_source(filename="81306.txt", content=raw)
        preview = self.imports.preview(source["source_id"])
        mapping = preview["mapping"]
        self.assertEqual(mapping["delimiter"], "\t")
        self.assertEqual(mapping["time_column"], 1)
        self.assertEqual(
            [channel["name"] for channel in mapping["channels"]],
            ["DA输出", "角位置给定", "角位置反馈"],
        )
        report = self.imports.validate(source["source_id"], mapping)
        self.assertTrue(report["ok_for_dataset"])
        self.assertEqual(report["sample_count"], 2)

    def test_sb_m0_imp_002_table_mapping_header_and_comments(self):
        raw = b"# note\n# another\nt,iq\n0,1\n0.001,2\n\n0.002,3\n"
        source = self.imports.register_source(filename="notes.csv", content=raw)
        probed = self.imports.probe(source["source_id"])
        mapping = {
            "header_row": 0,
            "data_start_row": 1,
            "delimiter": ",",
            "time_column": 0,
            "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "iq", "unit": "A"}],
        }
        preview = self.imports.preview(source["source_id"], mapping)
        self.assertEqual(preview["preview_rows"][0], ["0", "1"])
        self.assertEqual(len(preview["preview_rows"]), 3)
        self.assertEqual(probed["probe"]["adapter_name"], "csv_txt")

    def test_sb_m0_imp_003_timebase_uniform_and_nonuniform(self):
        uniform = evaluate_timebase([0, 1_000_000, 2_000_000, 3_000_000])
        self.assertTrue(uniform["uniform"])
        self.assertEqual(uniform["period_ns"], 1_000_000)

        nonuniform = evaluate_timebase([0, 1_000_000, 3_000_000])
        self.assertFalse(nonuniform["uniform"])
        self.assertEqual(nonuniform["kind"], "non_uniform")
        self.assertIn("suggested_sample_rate_hz", nonuniform)

        invalid = evaluate_timebase([0, 2, 1])
        self.assertEqual(invalid["kind"], "invalid")

        duplicates = evaluate_timebase([0, 1_000_000, 1_000_000, 2_000_000])
        self.assertFalse(duplicates["uniform"])
        self.assertEqual(duplicates["reason"], "non_monotonic")
        self.assertEqual(duplicates["equal_steps"], 1)
        self.assertAlmostEqual(duplicates["suggested_sample_rate_hz"], 1000.0)

        declared = declared_rate_timebase(4, 1000)
        self.assertTrue(declared["uniform"])
        self.assertEqual(declared["times_ns"], [0, 1_000_000, 2_000_000, 3_000_000])

    def test_sb_m0_imp_003_decimal_timestamps_are_exact(self):
        # 1 kHz written with 3 decimals: float32 parsing would jitter by ~12 µs near 1 s.
        lines = ["t,current"] + [f"{i / 1000:.3f},{i}" for i in range(1000)]
        source = self.imports.register_source(filename="uniform.csv", content="\n".join(lines).encode())
        mapping = {"header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
                   "time_mode": "relative", "channels": [{"column": 1, "name": "current", "unit": "A"}]}
        report = self.imports.validate(source["source_id"], mapping)
        self.assertTrue(report["ok_for_dataset"], report["timebase"])
        self.assertEqual(report["timebase"]["period_ns"], 1_000_000)
        self.assertEqual(time_cell_to_ns("1e-3", mode="relative", unit="s"), (1_000_000, 0))
        self.assertEqual(time_cell_to_ns("", mode="relative", unit="s"), (None, 1))
        self.assertEqual(time_cell_to_ns("abc", mode="relative", unit="s"), (None, 3))

    def test_sb_m0_imp_004_unit_and_missing_nan_inf(self):
        self.assertEqual(parse_cell("")[1], 1)
        self.assertEqual(parse_cell("NaN")[1], 1)
        self.assertEqual(parse_cell("not-a-number")[1], 3)
        self.assertEqual(parse_cell("Inf")[1], 3)
        value, quality, warning = parse_cell("1.5")
        self.assertEqual(quality, 0)
        self.assertEqual(value, struct.unpack("<f", struct.pack("<f", 1.5))[0])

        raw = b"t,current\n0,1\n0.001,\n0.002,bad\n0.003,Inf\n"
        source = self.imports.register_source(filename="quality.csv", content=raw)
        mapping = {
            "header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        report = self.imports.validate(source["source_id"], mapping)
        self.assertTrue(report["ok_for_dataset"])
        counts = report["quality_counts"]["current"]
        self.assertEqual(counts["MISSING"], 1)
        self.assertEqual(counts["DECODE_ERROR"], 2)
        self.assertEqual(counts["VALID"], 1)

    def test_sb_m0_imp_005_provenance_repeatability(self):
        raw = b"t,current,voltage\n0,1.0,2.0\n0.001,1.5,2.5\n0.002,2.0,3.0\n"
        source = self.imports.register_source(filename="run.csv", content=raw)
        mapping = self.mapping_uniform()
        self.jobs.start()
        first = self.imports.commit(source["source_id"], mapping, "import-key-aaaa")
        finished = self.wait(first["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        content, _ = self.jobs.read_content(finished["artifact_id"])
        result = json.loads(content)
        self.assertEqual(result["status"], "complete")
        dataset_id = result["dataset_id"]
        manifest = json.loads((self.store.workspace / dataset_id / "manifest.json").read_bytes())
        self.assertEqual(manifest["source"]["type"], "import")
        self.assertEqual(manifest["source"]["provenance"]["content_sha256"], source["content_sha256"])
        self.assertEqual(manifest["source"]["provenance"]["adapter_name"], "csv_txt")
        self.assertIn("mapping_snapshot", manifest["source"]["provenance"])

        replay = self.imports.commit(source["source_id"], mapping, "import-key-aaaa")
        self.assertEqual(replay["task_id"], first["task_id"])

    def test_sb_m0_imp_006_nonuniform_keeps_asset_not_dataset(self):
        raw = b"t,current\n0,1\n0.001,2\n0.003,3\n"
        source = self.imports.register_source(filename="jitter.csv", content=raw)
        mapping = {
            "header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        report = self.imports.validate(source["source_id"], mapping)
        self.assertFalse(report["ok_for_dataset"])
        self.assertEqual(report["import_asset"]["status"], "profile_incompatible")
        self.assertIn("suggested_sample_rate_hz", report)
        self.jobs.start()
        accepted = self.imports.commit(source["source_id"], mapping, "import-key-bbbb")
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        content, _ = self.jobs.read_content(finished["artifact_id"])
        result = json.loads(content)
        self.assertEqual(result["status"], "asset_only")
        self.assertIsNone(result["dataset_id"])
        self.assertTrue((self.store.workspace / "imports" / source["source_id"] / "asset" /
                         "import_report.json").exists())

    def test_declared_rate_rebuilds_uniform_axis_for_duplicate_stamps(self):
        # Instrument CSV with ms-rounded duplicates (like 81307.csv).
        lines = ["t,current"]
        t = 0.0
        for index in range(20):
            if index in {5, 12}:
                lines.append(f"{t:.3f},{index}")  # duplicate stamp
            else:
                t += 0.001
                lines.append(f"{t:.3f},{index}")
        source = self.imports.register_source(
            filename="dup.csv", content="\n".join(lines).encode(),
        )
        mapping = {
            "header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        failed = self.imports.validate(source["source_id"], mapping)
        self.assertFalse(failed["ok_for_dataset"])
        self.assertEqual(failed["import_asset"]["reason"], "non_monotonic")
        repaired = {
            **mapping,
            "time_axis_mode": "declared_rate",
            "sample_rate_hz": failed["suggested_sample_rate_hz"],
        }
        report = self.imports.validate(source["source_id"], repaired)
        self.assertTrue(report["ok_for_dataset"], report["timebase"])
        self.assertEqual(report["timebase"]["source"], "declared_rate")

        auto = self.imports.validate(source["source_id"], {**mapping, "auto_declared_rate": True})
        self.assertTrue(auto["ok_for_dataset"], auto["timebase"])
        self.assertEqual(auto["mapping_override"]["time_axis_mode"], "declared_rate")
        self.assertAlmostEqual(auto["mapping_override"]["sample_rate_hz"], 1000.0)

    def test_user_files_81307_csv_and_81306_txt_import_with_declared_rate(self):
        uploads = Path("/home/ubuntu/.cursor/projects/agent-repos-ServoBuddy/uploads")
        csv_path = uploads / "81307_9130.csv"
        txt_path = uploads / "81306_e62a.txt"
        if not csv_path.exists() or not txt_path.exists():
            self.skipTest("user upload fixtures not present")

        csv_source = self.imports.register_source(
            filename="81307.csv", content=csv_path.read_bytes(),
        )
        csv_map = {
            "header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
            "time_mode": "relative", "auto_declared_rate": True,
            "channels": [
                {"column": 1, "name": "I1", "unit": "1"},
                {"column": 2, "name": "I2", "unit": "1"},
                {"column": 3, "name": "I3", "unit": "1"},
                {"column": 4, "name": "I4", "unit": "1"},
            ],
        }
        csv_report = self.imports.validate(csv_source["source_id"], csv_map)
        self.assertTrue(csv_report["ok_for_dataset"], csv_report["timebase"])
        self.assertEqual(csv_report["sample_count"], 43128)
        self.assertEqual(csv_report["mapping_override"]["sample_rate_hz"], 1000.0)

        # End-to-end commit must materialize a Dataset (not asset_only).
        self.jobs.start()
        accepted = self.imports.commit(csv_source["source_id"], csv_map, "import-81307-auto")
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        content, _ = self.jobs.read_content(finished["artifact_id"])
        outcome = json.loads(content)
        self.assertIsNotNone(outcome.get("dataset_id"), outcome)

        txt_source = self.imports.register_source(
            filename="81306.txt", content=txt_path.read_bytes(),
        )
        txt_map = {
            "header_row": 0, "data_start_row": 1, "delimiter": "\t",
            "time_column": 1, "time_unit": "s", "time_mode": "relative",
            "time_axis_mode": "declared_rate", "sample_rate_hz": 10000,
            "channels": [
                {"column": 2, "name": "DA输出", "unit": "1"},
                {"column": 3, "name": "角位置给定", "unit": "1"},
                {"column": 4, "name": "角位置反馈", "unit": "1"},
            ],
        }
        txt_report = self.imports.validate(txt_source["source_id"], txt_map)
        self.assertTrue(txt_report["ok_for_dataset"], txt_report["timebase"])
        self.assertEqual(txt_report["sample_count"], 105280)

    def test_sb_m0_imp_007_zip_slip_and_limits(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("../evil.txt", "nope")
            archive.writestr("xl/workbook.xml", "<workbook/>")
        with self.assertRaises(ValueError):
            probe_xlsx(buffer.getvalue(), filename="evil.xlsx")

    def test_sb_m0_imp_008_atomic_import_no_partial_complete(self):
        raw = b"t,current\n0,1\n0.001,2\n"
        source = self.imports.register_source(filename="short.csv", content=raw)
        mapping = {
            "header_row": 0, "data_start_row": 1, "time_column": 0, "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        # Force execute path success and ensure only complete datasets are listed.
        self.jobs.start()
        accepted = self.imports.commit(source["source_id"], mapping, "import-key-cccc")
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        listed = {item["dataset_id"]: item["status"] for item in self.store.list_datasets()}
        content, _ = self.jobs.read_content(finished["artifact_id"])
        dataset_id = json.loads(content)["dataset_id"]
        self.assertEqual(listed[dataset_id], "complete")
        pending = list(self.store.workspace.glob("*.pending"))
        self.assertEqual(pending, [])

    def test_product_csv_roundtrip(self):
        stream = Stream(Simulator(), self.project_id)
        stream.start()
        stream.start_recording(self.store)
        stream.step(16)
        dataset_id = stream.stop_recording()
        stream.stop()

        csv_bytes, sidecar_bytes, _ = export_csv_sidecar(self.store, dataset_id)
        sidecar = json.loads(sidecar_bytes)
        mapping = mapping_from_sidecar(sidecar)
        source = self.imports.register_source(filename="export.csv", content=csv_bytes)
        self.jobs.start()
        accepted = self.imports.commit(source["source_id"], mapping, "import-key-dddd")
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        content, _ = self.jobs.read_content(finished["artifact_id"])
        imported_id = json.loads(content)["dataset_id"]
        original = list(self.store.open_replay(dataset_id).samples())
        imported = list(self.store.open_replay(imported_id).samples())
        self.assertEqual(len(original), len(imported))
        for (_, _, left), (_, _, right) in zip(original, imported):
            self.assertEqual(left, right)

    def test_xlsx_import_commit(self):
        raw = _xlsx_bytes([
            ["t", "current"],
            [0.0, 1.0],
            [0.001, 1.5],
            [0.002, 2.0],
        ])
        source = self.imports.register_source(filename="sheet.xlsx", content=raw)
        mapping = {
            "sheet": "Sheet1",
            "header_row": 0,
            "data_start_row": 1,
            "time_column": 0,
            "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        self.jobs.start()
        accepted = self.imports.commit(source["source_id"], mapping, "import-key-eeee")
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        content, _ = self.jobs.read_content(finished["artifact_id"])
        self.assertEqual(json.loads(content)["status"], "complete")

    def test_import_region_units_transpose_rate_and_nonuniform_mark(self):
        raw = "实验说明\n不要删\nt_ms,current(A)\n0,1\n1,2\n2,3\n".encode()
        source = self.imports.register_source(filename="preamble.csv", content=raw)
        preview = self.imports.preview(source["source_id"])
        mapping = preview["mapping"]
        self.assertEqual(mapping["header_row"], 2)
        self.assertEqual(mapping["data_start_row"], 3)
        self.assertEqual(mapping["time_column"], 0)
        self.assertEqual(mapping["time_unit"], "ms")
        self.assertEqual(mapping["channels"][0]["name"], "current")
        self.assertEqual(mapping["channels"][0]["unit"], "A")
        self.assertEqual(preview["preview_rows"][0], ["0", "1"])
        self.assertEqual(preview["grid_preview"][0], ["实验说明"])
        report = self.imports.validate(source["source_id"], mapping)
        self.assertTrue(report["ok_for_dataset"])
        self.assertEqual(report["timebase"]["period_ns"], 1_000_000)

        bare = self.imports.register_source(filename="bare.csv", content=b"1,10\n2,20\n3,30\n")
        bare_preview = self.imports.preview(bare["source_id"])
        self.assertIsNone(bare_preview["mapping"]["header_row"])
        self.assertEqual(bare_preview["mapping"]["channels"][0]["name"], "col_1")
        declared = {
            "header_row": None,
            "data_start_row": 0,
            "time_column": None,
            "time_axis_mode": "declared_rate",
            "sample_rate_hz": 10,
            "time_unit": "s",
            "time_mode": "relative",
            "channels": [
                {"column": 0, "name": "a", "unit": "1"},
                {"column": 1, "name": "b", "unit": "V"},
            ],
        }
        declared_report = self.imports.validate(bare["source_id"], declared)
        self.assertTrue(declared_report["ok_for_dataset"])
        self.assertEqual(declared_report["timebase"]["source"], "declared_rate")
        self.assertEqual(declared_report["timebase"]["period_ns"], 100_000_000)
        self.assertEqual(declared_report["sample_count"], 3)
        with self.assertRaises(AppError) as missing_rate:
            self.imports.validate(bare["source_id"], {**declared, "time_axis_mode": "column"})
        self.assertEqual(missing_rate.exception.code, "IMPORT_TIME_COLUMN_REQUIRED")

        flipped = self.imports.register_source(
            filename="flip.csv",
            content=b"t,0,0.001,0.002\ncurrent,1,2,3\n",
        )
        transposed = {
            "orientation": "rows",
            "header_row": 0,
            "data_start_row": 1,
            "time_column": 0,
            "time_unit": "s",
            "time_mode": "relative",
            "channels": [{"column": 1, "name": "current", "unit": "A"}],
        }
        flipped_preview = self.imports.preview(flipped["source_id"], transposed)
        self.assertEqual(flipped_preview["preview_rows"][0], ["0", "1"])
        self.assertEqual(len(flipped_preview["preview_rows"]), 3)
        flipped_report = self.imports.validate(flipped["source_id"], transposed)
        self.assertTrue(flipped_report["ok_for_dataset"])
        self.assertEqual(flipped_report["timebase"]["period_ns"], 1_000_000)

        self.assertEqual(time_cell_to_ns("5", mode="relative", unit="μs")[0], 5_000)
        self.assertEqual(time_cell_to_ns("5", mode="relative", unit="µs")[0], 5_000)

        uneven = self.imports.register_source(
            filename="uneven.csv",
            content=b"t,v\n0,1\n0.001,2\n0.004,3\n",
        )
        strict = {
            "header_row": 0,
            "data_start_row": 1,
            "time_column": 0,
            "time_unit": "s",
            "time_mode": "relative",
            "auto_declared_rate": False,
            "channels": [{"column": 1, "name": "v", "unit": "1"}],
        }
        marked = self.imports.validate(uneven["source_id"], strict)
        self.assertFalse(marked["ok_for_dataset"])
        self.assertEqual(marked["timebase"]["kind"], "non_uniform")
        self.assertEqual(marked["sampling"], "non_uniform")

    def test_mat_v7_roundtrip_and_reject_hdf5_and_npy(self):
        import numpy as np
        from scipy.io import savemat

        buffer = io.BytesIO()
        savemat(buffer, {"t": np.array([0.0, 0.001, 0.002]), "current": np.array([1.0, 2.0, 3.0])})
        source = self.imports.register_source(filename="run.mat", content=buffer.getvalue())
        preview = self.imports.preview(source["source_id"])
        self.assertEqual(preview["probe"]["adapter_name"], "mat")
        self.assertEqual(preview["mapping"]["time_column"], 0)
        self.assertEqual(preview["mapping"]["channels"][0]["name"], "current")
        report = self.imports.validate(source["source_id"], preview["mapping"])
        self.assertTrue(report["ok_for_dataset"])
        self.assertEqual(report["timebase"]["period_ns"], 1_000_000)

        hdf = self.imports.register_source(filename="new.mat", content=b"\x89HDF\r\n\x1a\n")
        with self.assertRaises(AppError) as raised:
            self.imports.probe(hdf["source_id"])
        self.assertEqual(raised.exception.code, "IMPORT_PROBE_FAILED")
        self.assertIn("v7.3", str(raised.exception))

        npy = self.imports.register_source(filename="data.npy", content=b"\x93NUMPY")
        with self.assertRaises(AppError) as raised_npy:
            self.imports.probe(npy["source_id"])
        self.assertEqual(raised_npy.exception.code, "IMPORT_FORMAT_UNSUPPORTED")

    def test_import_commit_under_deep_windows_like_workspace(self):
        # Repro WinError 3 from Downloads\\ServoBuddy-… (2)\\workspace\\…\\artifacts\\.staging\\…
        deep = (
            Path(tempfile.mkdtemp())
            / "Downloads"
            / "ServoBuddy-cursor-workbench-ux-cleanup-1307 (2)"
            / "workspace"
            / "servobuddy"
        )
        store = DatasetStore(deep)
        workbench = AnalysisWorkbench(store)
        jobs = AnalysisJobs(workbench, "11111111-1111-4111-8111-111111111111")
        jobs.start()
        try:
            source = jobs.imports.register_source(
                filename="chirp.txt",
                content=b"time\tchirp\tposition\n0\t0.1\t0.2\n0.000390625\t0.3\t0.4\n",
            )
            mapping = {
                "header_row": 0, "data_start_row": 1, "delimiter": "\t",
                "time_column": 0, "time_unit": "s", "time_mode": "relative",
                "channels": [
                    {"column": 1, "name": "chirp", "unit": "1"},
                    {"column": 2, "name": "position", "unit": "1"},
                ],
            }
            accepted = jobs.submit_import(
                {"source_id": source["source_id"], "mapping": mapping}, str(uuid4()),
            )
            finished = None
            for _ in range(200):
                finished = jobs.get_task(accepted["task_id"])
                if finished["status"] in {"succeeded", "failed", "cancelled"}:
                    break
                time.sleep(0.05)
            self.assertIsNotNone(finished)
            self.assertEqual(finished["status"], "succeeded", finished.get("error"))
            content, _ = jobs.read_content(finished["artifact_id"])
            self.assertIsNotNone(json.loads(content).get("dataset_id"))
        finally:
            jobs.close()


if __name__ == "__main__":
    unittest.main()
