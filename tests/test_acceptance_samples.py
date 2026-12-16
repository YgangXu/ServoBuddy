"""Acceptance sample files: committed bytes match the generator and import into Datasets."""

import importlib.util
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.dataset import DatasetStore
from servobuddy.import_service import ImportService

SAMPLES = ROOT / "samples" / "acceptance"
_spec = importlib.util.spec_from_file_location("make_samples", SAMPLES / "make_samples.py")
make_samples = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(make_samples)


def _members(archive_bytes):
    with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


class AcceptanceSamples(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.root = root
        self.imports = ImportService(self.store, "11111111-1111-4111-8111-111111111111")
        self.workbench = AnalysisWorkbench(self.store)

    def load(self, name, units, time_unit="s"):
        source = self.imports.register_source(filename=name, content=(SAMPLES / name).read_bytes())
        preview = self.imports.preview(source["source_id"])
        mapping = {**preview["mapping"], "time_unit": time_unit}
        for channel, unit in zip(mapping["channels"], units, strict=True):
            channel["unit"] = channel["source_unit"] = unit
        report = self.imports.validate(source["source_id"], mapping)
        self.assertTrue(report["ok_for_dataset"], name)
        result = self.imports.execute_import({
            "source_id": source["source_id"], "mapping": mapping,
            "adapter_name": preview["probe"]["adapter_name"],
            "adapter_version": preview["probe"]["adapter_version"],
        })
        return report, result

    def selection(self, result, index):
        manifest = json.loads((self.root / result["dataset_id"] / "manifest.json").read_text("utf-8"))
        return {"dataset_id": result["dataset_id"], "channel_id": manifest["channels"][index]["channel_id"],
                "first": 0, "manifest_hash": result["manifest_hash"]}

    def test_committed_files_match_generator(self):
        for name, content in make_samples.build().items():
            committed = (SAMPLES / name).read_bytes()
            if name.endswith(".xlsx"):
                # DEFLATE output differs between zlib builds; compare the archive members.
                self.assertEqual(_members(committed), _members(content), name)
            else:
                self.assertEqual(committed, content, name)

    def test_samples_import_and_show_designed_features(self):
        _, sine = self.load("01_sine_mix.csv", ["A", "V"])
        fft = self.workbench.run({"tool": "fft", "count": 2048, "nfft": 2048, "window": "hann",
                                  "remove_dc": True, "input": self.selection(sine, 0)})
        self.assertEqual([peak["frequency_hz"] for peak in fft["metrics"]["peaks"][:2]], [50.0, 400.0])

        _, step = self.load("02_chirp_step.txt", ["1", "1"])
        transient = self.workbench.run({"tool": "transient", "count": 4096, "input": self.selection(step, 1)})
        self.assertAlmostEqual(transient["metrics"]["overshoot_pct"], 37.2, delta=1.5)

        _, pair = self.load("03_delay_pair.csv", ["A", "A"])
        lag = self.workbench.run({"tool": "correlation", "count": 2048, "max_lag": 50,
                                  "input": self.selection(pair, 0), "comparison": self.selection(pair, 1)})
        self.assertEqual(lag["metrics"]["best_lag_samples"], 12)

        report, _ = self.load("04_quality_issues.csv", ["A"], time_unit="ms")
        counts = report["quality_counts"]["current_A"]
        self.assertEqual((counts["MISSING"], counts["DECODE_ERROR"]), (3, 3))

        report, _ = self.load("05_motor.xlsx", ["A", "deg"])
        self.assertEqual(report["sample_count"], 2048)


if __name__ == "__main__":
    unittest.main()
