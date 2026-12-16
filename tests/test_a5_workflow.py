"""A2 STFT/SNR, A5 comparison, workflow chain and rerun (SB-M0-ANL-001, 008, 012, 014, 015, 017)."""

import json
import math
import random
import sys
import tempfile
import time
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from servobuddy.analysis_job import AnalysisJobs
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.dataset import DatasetStore
from servobuddy.signal_analysis import AnalysisError
from servobuddy.spectral_analysis import spectrum, stft
from test_a3_processing import PERIOD_NS, RATE, selection, write_dataset


class SpectralAdditions(unittest.TestCase):
    """SB-M0-ANL-008 STFT and A1/A2 SNR/SINAD gap."""

    def test_stft_tracks_frequency_change(self):
        values = [math.sin(math.tau * (50 if index < 1024 else 200) * index / RATE) for index in range(2048)]
        metrics, frames = stft([(value, 0) for value in values], RATE, window="hann",
                               segment_length=256, hop=128)
        self.assertEqual(metrics["frame_count"], len(frames))
        self.assertEqual(metrics["bin_count"], 129)
        spacing = RATE / 256

        def peak(row):
            return max(range(len(row)), key=row.__getitem__) * spacing

        self.assertAlmostEqual(peak(frames[0][1]), 50, delta=spacing)
        self.assertAlmostEqual(peak(frames[-1][1]), 200, delta=spacing)
        self.assertAlmostEqual(frames[0][0], 128 / RATE)
        self.assertAlmostEqual(max(frames[0][1]), 1.0, delta=0.05)

    def test_stft_rejects_invalid_and_oversized(self):
        samples = [(0.0, 0)] * 4096
        with self.assertRaises(AnalysisError):
            stft(samples, RATE, window="hann", segment_length=256, hop=0)
        with self.assertRaises(AnalysisError) as raised:
            stft(samples, RATE, window="hann", segment_length=16, hop=1)
        self.assertEqual(raised.exception.code, "ANALYSIS_RESOURCE_LIMIT")
        with self.assertRaises(AnalysisError):
            stft(samples[:-1] + [(0.0, 1)], RATE, window="hann", segment_length=256, hop=256)

    def test_snr_matches_known_noise_level(self):
        rng = random.Random(7)
        amplitude, sigma, size = 1.0, 0.01, 4096
        values = [amplitude * math.sin(math.tau * 125 * index / RATE) + rng.gauss(0, sigma)
                  for index in range(size)]
        result, _ = spectrum([(value, 0) for value in values], RATE, nfft=size, window="hann",
                             remove_dc=True)
        expected = 10 * math.log10((amplitude ** 2 / 2) / sigma ** 2)
        self.assertAlmostEqual(result["snr_db"], expected, delta=0.5)
        self.assertLessEqual(result["sinad_db"], result["snr_db"] + 1e-9)
        self.assertAlmostEqual(result["noise_rms"], sigma, delta=sigma * 0.1)


class WorkbenchTools(unittest.TestCase):
    """SB-M0-ANL-012/014 and §7.12.2 transient tool through the workbench contract."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = DatasetStore(Path(self.temp.name) / "workspace")
        self.workbench = AnalysisWorkbench(self.store)
        rng = random.Random(3)
        base = [math.sin(index * 0.05) + rng.gauss(0, 0.3) for index in range(600)]
        self.reference, self.ref_ids = write_dataset(self.store, {"x": ("A", base)})
        # Same signal recorded 5 samples later on the shared clock, with a small offset.
        later = [value + 0.1 for value in base[5:]]
        self.later, self.later_ids = write_dataset(self.store, {"x": ("A", later)}, t0_ns=5 * PERIOD_NS)

    def test_compare_time_alignment_and_error_metrics(self):
        request = {
            "tool": "compare", "count": 100, "alignment": "time",
            "input": selection(self.reference, self.ref_ids["x"], first=50),
            "comparison": selection(self.later, self.later_ids["x"]),
        }
        summary = self.workbench.run(request)
        metrics = summary["metrics"]
        self.assertEqual(summary["sources"][1]["first"], 45)
        self.assertAlmostEqual(metrics["mean_error"], 0.1, places=6)
        self.assertAlmostEqual(metrics["max_abs_error"], 0.1, places=6)
        self.assertAlmostEqual(metrics["pearson_r"], 1.0, places=6)
        offset = self.workbench.run({**request, "alignment": "offset",
                                     "comparison": selection(self.later, self.later_ids["x"], first=50)})
        self.assertGreater(offset["metrics"]["rmse"], 0.1)

    def test_time_alignment_rejects_uncovered_and_fractional(self):
        shifted, ids = write_dataset(self.store, {"x": ("A", [0.0] * 50)}, t0_ns=PERIOD_NS // 2)
        with self.assertRaises(AnalysisError) as raised:
            self.workbench.run({"tool": "compare", "count": 10, "alignment": "time",
                                "input": selection(self.reference, self.ref_ids["x"], first=10),
                                "comparison": selection(shifted, ids["x"])})
        self.assertEqual(raised.exception.code, "ANALYSIS_ALIGNMENT_UNSUPPORTED")
        with self.assertRaises(AnalysisError):
            self.workbench.run({"tool": "compare", "count": 100, "alignment": "time",
                                "input": selection(self.reference, self.ref_ids["x"], first=0),
                                "comparison": selection(self.later, self.later_ids["x"])})

    def test_cross_correlation_tool_finds_recording_delay(self):
        summary = self.workbench.run({
            "tool": "correlation", "count": 400, "max_lag": 20,
            "input": selection(self.reference, self.ref_ids["x"], first=100),
            "comparison": selection(self.later, self.later_ids["x"], first=100),
        })
        self.assertEqual(summary["metrics"]["mode"], "cross")
        self.assertEqual(summary["metrics"]["best_lag_samples"], -5)
        self.assertEqual(summary["series_count"], 41)

    def test_transient_tool(self):
        tau = 0.02
        values = [0.0] * 20 + [2 * (1 - math.exp(-index / RATE / tau)) for index in range(480)]
        step, ids = write_dataset(self.store, {"speed": ("rpm", values)})
        summary = self.workbench.run({"tool": "transient", "count": 500,
                                      "input": selection(step, ids["speed"])})
        self.assertAlmostEqual(summary["metrics"]["rise_time_s"], tau * math.log(9), delta=2 / RATE)
        self.assertEqual(summary["metric_units"]["rise_time_s"], "s")
        self.assertEqual(summary["metric_units"]["peak_value"], "rpm")


class WorkflowAndRerun(unittest.TestCase):
    """SB-M0-ANL-015 workflow, SB-M0-ANL-001 rerun and SB-M0-ANL-017 invalid input via Task Engine."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = DatasetStore(Path(self.temp.name) / "workspace")
        self.workbench = AnalysisWorkbench(self.store)
        self.jobs = AnalysisJobs(self.workbench, str(uuid4()))
        self.jobs.start()
        self.addCleanup(self.jobs.close)
        # Bin-centred tones (bins 20 and 300) so amplitudes carry no scalloping loss.
        values = [math.sin(math.tau * 20 * index / 1024) + 0.5 * math.sin(math.tau * 300 * index / 1024)
                  for index in range(1024)]
        self.written, self.ids = write_dataset(self.store, {"current": ("A", values)})

    def wait(self, task_id):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            task = self.jobs.get_task(task_id)
            if task["status"] in ("succeeded", "failed", "cancelled"):
                return task
            time.sleep(0.02)
        self.fail("task did not finish")

    def workflow(self):
        return {
            "input": selection(self.written, self.ids["current"]), "count": 1024,
            "steps": [
                {"operation": "filter", "parameters": {"family": "iir", "kind": "lowpass",
                                                       "cutoff_hz": 100.0, "order": 4,
                                                       "direction": "zero_phase"}},
                {"operation": "scale", "parameters": {"scale": 2.0, "offset": 0.0}},
            ],
            "analysis": {"tool": "fft", "nfft": 1024, "window": "hann", "remove_dc": True},
        }

    def test_workflow_records_nodes_and_rerun_creates_new_run(self):
        accepted = self.jobs.submit_workflow(self.workflow(), "workflow-key-0001")
        task = self.wait(accepted["task_id"])
        self.assertEqual(task["status"], "succeeded", task)
        content, _ = self.jobs.read_content(task["artifact_id"])
        result = json.loads(content)
        nodes = result["workflow"]["nodes"]
        self.assertEqual([node["tool"] for node in nodes], ["transform", "transform", "fft"])
        self.assertEqual(nodes[1]["input"]["dataset_id"], nodes[0]["output"]["dataset_id"])
        self.assertEqual(nodes[2]["input"]["dataset_id"], nodes[1]["output"]["dataset_id"])
        self.assertAlmostEqual(result["metrics"]["dominant_frequency_hz"], 20 * RATE / 1024)
        self.assertAlmostEqual(result["metrics"]["dominant_amplitude"], 2.0, delta=0.05)
        refs = {ref["id"] for ref in self.jobs.get_artifact(task["artifact_id"])["source_refs"]}
        self.assertIn(self.written["dataset_id"], refs)
        self.assertIn(nodes[1]["output"]["dataset_id"], refs)

        again = self.jobs.rerun(accepted["analysis_run_id"], "workflow-rerun-0001")
        self.assertNotEqual(again["task_id"], accepted["task_id"])
        rerun = self.wait(again["task_id"])
        self.assertEqual(rerun["status"], "succeeded")
        second = json.loads(self.jobs.read_content(rerun["artifact_id"])[0])
        self.assertEqual(second["metrics"]["dominant_frequency_hz"], result["metrics"]["dominant_frequency_hz"])
        self.assertNotEqual(second["workflow"]["nodes"][0]["output"]["dataset_id"],
                            nodes[0]["output"]["dataset_id"])
        listed = {run["task_type"] for run in self.jobs.list_runs()}
        self.assertIn("analysis.workflow", listed)

    def test_workflow_invalid_requests_rejected_before_queueing(self):
        for broken in (
            {**self.workflow(), "steps": []},
            {**self.workflow(), "analysis": {"tool": "transform"}},
            {**self.workflow(), "steps": [{"operation": "teleport"}]},
            {**self.workflow(), "steps": [{"operation": "scale", "parameters": {"gain": 2.0}}]},
            {**self.workflow(), "analysis": {"tool": "fft", "nfft": 1000, "window": "hann"}},
        ):
            with self.subTest(broken=broken):
                with self.assertRaises(ValueError):
                    self.jobs.submit_workflow(broken, "workflow-bad-0001")

    def test_failed_step_fails_task_with_structured_code(self):
        request = self.workflow()
        request["steps"] = [{"operation": "upsample", "parameters": {"factor": 64}}]
        task = self.wait(self.jobs.submit_workflow(request, "workflow-fail-0001")["task_id"])
        self.assertEqual(task["status"], "failed")
        self.assertEqual(task["error"]["code"], "ANALYSIS_RESOURCE_LIMIT")

    def test_single_tools_submit_as_tasks(self):
        task = self.wait(self.jobs.submit({
            "tool": "stft", "count": 1024, "segment_length": 128, "hop": 64,
            "input": selection(self.written, self.ids["current"]),
        }, "stft-task-0001")["task_id"])
        self.assertEqual(task["status"], "succeeded", task)
        result = json.loads(self.jobs.read_content(task["artifact_id"])[0])
        self.assertEqual(len(result["bins"]), result["metrics"]["frame_count"])


class WorkflowHttp(unittest.TestCase):
    """POST /projects/{id}/analysis-workflows and /analysis-runs/{id}/rerun return 202 + Location."""

    def setUp(self):
        import threading
        from test_analysis_task import AnalysisHttpTests
        from servobuddy.web_server import Server
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.server = Server(0, directory)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(AnalysisHttpTests.close, self, thread)
        self.token = None
        self.request = AnalysisHttpTests.request.__get__(self)
        AnalysisHttpTests.login(self)

    def wait(self, location):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            status, _, payload = self.request(location)
            task = json.loads(payload)
            if task["status"] in ("succeeded", "failed"):
                return task
            time.sleep(0.05)
        self.fail("task did not finish")

    def test_workflow_and_rerun_routes(self):
        app = self.server.app
        values = [math.sin(math.tau * 8 * index / 256) for index in range(256)]
        written, ids = write_dataset(app.store, {"x": ("A", values)})
        body = {"input": selection(written, ids["x"]), "count": 256,
                "steps": [{"operation": "derivative", "parameters": {"order": 1}}],
                "analysis": {"tool": "statistics", "variance_mode": "population"}}
        status, headers, payload = self.request(
            f"/api/v1/projects/{app.project_id}/analysis-workflows", method="POST", body=body,
            headers={"Idempotency-Key": "http-workflow-0001"})
        self.assertEqual(status, 202, payload)
        accepted = json.loads(payload)
        self.assertEqual(self.wait(headers["Location"])["status"], "succeeded")
        status, headers, payload = self.request(
            f"/api/v1/analysis-runs/{accepted['analysis_run_id']}/rerun", method="POST", body={},
            headers={"Idempotency-Key": "http-rerun-0001"})
        self.assertEqual(status, 202, payload)
        self.assertEqual(self.wait(headers["Location"])["status"], "succeeded")


if __name__ == "__main__":
    unittest.main()
