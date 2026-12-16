"""Dataset Query Port boundary for Analysis Service (A1)."""

import sys
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.analysis_workbench import AnalysisWorkbench, normalize_analysis_request
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.dataset_query import StoreDatasetQuery
from servobuddy.signal_analysis import AnalysisError


class DatasetQueryPortTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.query = StoreDatasetQuery(self.store)
        self.workbench = AnalysisWorkbench(self.store, query=self.query)

    def record(self):
        stream = Stream(Simulator(), str(uuid4()))
        stream.start()
        stream.start_recording(self.store)
        stream.step(16)
        dataset_id = stream.stop_recording()
        stream.stop()
        return self.workbench.inspect(dataset_id)

    def test_query_port_returns_signal_reference_without_mutating_dataset(self):
        info = self.record()
        manifest = self.store.workspace / info["dataset_id"] / "manifest.json"
        original = manifest.read_bytes()
        window = self.query.read_window(
            dataset_id=info["dataset_id"],
            channel_id=info["channels"][0]["channel_id"],
            from_sample_index=info["first"],
            sample_count=8,
            expected_manifest_hash=info["manifest_hash"],
            quality_policy={"include_codes": [0], "exclude_codes": [1, 2, 3, 4]},
        )
        self.assertEqual(window.signal.source_dataset_id, info["dataset_id"])
        self.assertEqual(window.signal.source_manifest_hash, info["manifest_hash"])
        self.assertEqual(window.signal.sample_count, 8)
        self.assertEqual(len(window.samples), 8)
        self.assertEqual(manifest.read_bytes(), original)

    def test_query_port_rejects_manifest_mismatch(self):
        info = self.record()
        with self.assertRaises(AnalysisError) as error:
            self.query.read_window(
                dataset_id=info["dataset_id"],
                channel_id=info["channels"][0]["channel_id"],
                from_sample_index=info["first"],
                sample_count=4,
                expected_manifest_hash="0" * 64,
                quality_policy={"include_codes": [0], "exclude_codes": [1, 2, 3, 4]},
            )
        self.assertEqual(error.exception.code, "ANALYSIS_SNAPSHOT_MISMATCH")

    def test_normalize_accepts_section_11_analysis_type_body(self):
        info = self.record()
        body = normalize_analysis_request({
            "analysis_type": "statistics",
            "dataset_ref": {"id": info["dataset_id"], "manifest_hash": info["manifest_hash"]},
            "channel_ids": [info["channels"][0]["channel_id"]],
            "from_sample_index": info["first"],
            "sample_count": 8,
            "quality_policy": {"include_codes": [0], "exclude_codes": [1, 2, 3, 4]},
            "parameters": {"variance_mode": "sample"},
        })
        self.assertEqual(body["tool"], "statistics")
        self.assertEqual(body["count"], 8)
        self.assertEqual(body["variance_mode"], "sample")
        result = self.workbench.run(body)
        self.assertEqual(result["metrics"]["variance_mode"], "sample")
        self.assertEqual(result["analysis_type"], "statistics")
        self.assertTrue(result["metric_entries"])
