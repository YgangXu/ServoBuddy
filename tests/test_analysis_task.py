import json
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from uuid import uuid4

import dataset_prototype
from servobuddy.analysis_job import AnalysisJobs, JobError
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.web_server import Server


class AnalysisTaskTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.workbench = AnalysisWorkbench(self.store)
        self.project_id = str(uuid4())
        self.jobs = AnalysisJobs(self.workbench, self.project_id)
        self.addCleanup(self.jobs.close)

    def record(self):
        stream = Stream(Simulator(), self.project_id)
        stream.start()
        stream.start_recording(self.store)
        stream.step(32)
        dataset_id = stream.stop_recording()
        stream.stop()
        return self.workbench.inspect(dataset_id)

    def request(self, info, *, count=16, manifest_hash=None):
        return {
            "tool": "statistics", "count": count, "variance_mode": "population",
            "input": {
                "dataset_id": info["dataset_id"],
                "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"],
                "manifest_hash": info["manifest_hash"] if manifest_hash is None else manifest_hash,
            },
        }

    def wait(self, task_id):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            task = self.jobs.get_task(task_id)
            if task["status"] in ("succeeded", "failed", "cancelled"):
                return task
            time.sleep(0.02)
        self.fail(f"task did not finish: {self.jobs.get_task(task_id)}")

    def test_paired_artifacts_preserve_direction_and_window(self):
        info = self.record()
        args = self.request(info, count=32)
        other = dict(args["input"], channel_id=info["channels"][1]["channel_id"])
        self.jobs.start()
        for tool in ("scatter", "response"):
            request = dict(args, tool=tool, comparison=other, segment_length=16)
            with self.assertRaises(ValueError):
                self.jobs.submit(dict(request, comparison=args["input"]), "invalid-" + tool)
            accepted = self.jobs.submit(request, "paired-test-" + tool)
            task = self.wait(accepted["task_id"])
            self.assertEqual(task["status"], "succeeded", task)
            saved = json.loads(self.jobs.read_content(task["artifact_id"])[0])
            self.assertEqual(saved["sources"][1]["channel_id"], other["channel_id"])
            self.assertEqual(saved["series_count"], len(saved["bins"]))
            if tool == "scatter":
                self.assertEqual(len(saved["bins"]), 32)
                self.assertAlmostEqual(saved["metrics"]["pearson_r"], -1)
            else:
                self.assertGreater(saved["metrics"]["response_bins"], 0)
                self.assertEqual(len(saved["bins"][0]), 6)

    def test_discard_run_hides_history_and_derived_output(self):
        info = self.record()
        self.jobs.start()
        accepted = self.jobs.submit({
            "tool": "transform", "operation": "sqrt", "count": 16,
            "input": {
                "dataset_id": info["dataset_id"],
                "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"],
                "manifest_hash": info["manifest_hash"],
            },
            "parameters": {},
        }, "discard-transform-0001")
        task = self.wait(accepted["task_id"])
        self.assertEqual(task["status"], "succeeded", task)
        content = json.loads(self.jobs.read_content(task["artifact_id"])[0])
        derived_id = content["metrics"]["derived"]["dataset_id"]
        self.assertTrue(any(item["dataset_id"] == derived_id for item in self.store.list_datasets()))
        self.assertTrue(any(
            run["analysis_run_id"] == accepted["analysis_run_id"] for run in self.jobs.list_runs()
        ))
        result = self.jobs.discard_run(accepted["analysis_run_id"])
        self.assertEqual(result["status"], "discarded")
        self.assertIn(derived_id, result["discarded_datasets"])
        self.assertFalse(any(
            run["analysis_run_id"] == accepted["analysis_run_id"] for run in self.jobs.list_runs()
        ))
        self.assertFalse(any(item["dataset_id"] == derived_id for item in self.store.list_datasets()))

    def test_sb_m0_api_010_queued_task_keeps_snapshot_and_reopens_artifact(self):
        info = self.record()
        manifest = self.store.workspace / info["dataset_id"] / "manifest.json"
        original = manifest.read_bytes()
        accepted = self.jobs.submit(self.request(info), "analysis-key-1")
        self.assertEqual(accepted["status"], "queued")
        queued = self.jobs.get_task(accepted["task_id"])
        self.assertEqual(queued["status"], "queued")
        self.assertEqual(queued["result_refs"], [])
        self.assertEqual(queued["input_refs"][0]["content_hash"], info["manifest_hash"])
        self.assertEqual(queued["task_type"], "analysis.statistics")
        snapshot_hash = queued["input_snapshot_hash"]

        self.jobs.start()
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        self.assertEqual(finished["input_snapshot_hash"], snapshot_hash)
        self.assertEqual(finished["result_refs"][0]["type"], "artifact")
        artifact = self.jobs.get_artifact(finished["artifact_id"])
        self.assertEqual(artifact["lifecycle_status"], "complete")
        self.assertEqual(artifact["source_refs"][0]["content_hash"], info["manifest_hash"])
        content, media_type = self.jobs.read_content(artifact["artifact_id"])
        saved = json.loads(content)
        self.assertEqual(media_type, "application/json")
        self.assertEqual(saved["analysis_result_id"], accepted["analysis_run_id"])
        self.assertEqual(saved["sources"][0]["manifest_hash"], info["manifest_hash"])
        self.assertEqual(saved["sources"][0]["count"], 16)
        self.assertEqual(manifest.read_bytes(), original)
        reopened, _ = self.jobs.read_content(artifact["artifact_id"])
        self.assertEqual(reopened, content)

        run = self.jobs.get_run(accepted["analysis_run_id"])
        self.assertEqual((run["status"], run["snapshot_hash"], run["artifact_id"]),
                         ("succeeded", snapshot_hash, artifact["artifact_id"]))

    def test_sb_m0_api_013_idempotency_key_rejects_a_different_body(self):
        info = self.record()
        body = self.request(info)
        first = self.jobs.submit(body, "same-analysis-key")
        replay = self.jobs.submit(body, "same-analysis-key")
        self.assertEqual(replay, first)
        with self.assertRaises(JobError) as error:
            self.jobs.submit(self.request(info, count=8), "same-analysis-key")
        self.assertEqual((error.exception.status, error.exception.code), (409, "IDEMPOTENCY_KEY_REUSED"))
        runs = self.jobs.list_runs()
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["dataset_ids"], [info["dataset_id"]])

    def test_snapshot_mismatch_fails_without_a_complete_artifact(self):
        info = self.record()
        accepted = self.jobs.submit(self.request(info, manifest_hash="0" * 64), "mismatch-key-01")
        self.jobs.start()
        finished = self.wait(accepted["task_id"])
        self.assertEqual(finished["status"], "failed")
        self.assertEqual(finished["error"]["code"], "ANALYSIS_SNAPSHOT_MISMATCH")
        self.assertEqual(finished["result_refs"], [])
        self.assertEqual(finished["input_refs"][0]["content_hash"], "0" * 64)

    def test_running_task_restarts_as_interrupted_without_an_artifact(self):
        info = self.record()
        accepted = self.jobs.submit(self.request(info), "restart-key-01")
        with self.jobs._db() as connection, connection:
            connection.execute(
                "UPDATE tasks SET status='running', started_at=created_at WHERE task_id=?",
                (accepted["task_id"],),
            )
        restarted = AnalysisJobs(self.workbench, self.project_id)
        self.addCleanup(restarted.close)
        task = restarted.get_task(accepted["task_id"])
        # Analysis tasks use retry_if_idempotent: a crashed running attempt is
        # re-queued instead of forging a complete Artifact.
        self.assertEqual(task["status"], "queued")
        self.assertEqual(task["error"]["code"], "TASK_LEASE_EXPIRED")
        self.assertEqual(task["result_refs"], [])
        restarted.start()
        finished = self.wait(accepted["task_id"]) if hasattr(self, "wait") else None
        if finished is None:
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                finished = restarted.get_task(accepted["task_id"])
                if finished["status"] in ("succeeded", "failed", "cancelled"):
                    break
                time.sleep(0.02)
        self.assertEqual(finished["status"], "succeeded")
        self.assertEqual(finished["result_refs"][0]["type"], "artifact")

    def test_sb_m0_art_001_and_005_complete_artifact_is_immutable(self):
        info = self.record()
        accepted = self.jobs.submit(self.request(info), "artifact-key-01")
        self.jobs.start()
        finished = self.wait(accepted["task_id"])
        artifact_id = finished["artifact_id"]
        with self.assertRaises(JobError) as replaced:
            self.jobs._commit_files(artifact_id, b"{}", [], {})
        self.assertEqual(replaced.exception.code, "ARTIFACT_IMMUTABLE")
        content_path = self.store.workspace / self.jobs.get_artifact(artifact_id)["storage_ref"]
        original = content_path.read_bytes()
        content_path.write_bytes(original + b" ")
        with self.assertRaises(JobError) as tampered:
            self.jobs.read_content(artifact_id)
        self.assertEqual(tampered.exception.code, "ARTIFACT_HASH_MISMATCH")
        content_path.write_bytes(original)


class AnalysisHttpTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.server = Server(0, directory)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.close, thread)
        self.token = None

    def close(self, thread):
        self.server.shutdown()
        thread.join()
        self.server.server_close()

    def request(self, path, *, method="GET", body=None, headers=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        request_headers = {"Origin": self.server.origin}
        if self.token:
            request_headers["Authorization"] = f"Bearer {self.token}"
        if body is not None:
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        try:
            connection.request(method, path, json.dumps(body) if body is not None else None, request_headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def login(self):
        status, _, page = self.request("/")
        self.assertEqual(status, 200)
        import re
        token = re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', page)[1].decode()
        status, _, payload = self.request("/api/v1/session/exchange", method="POST",
                                           body={"bootstrap_token": token})
        self.assertEqual(status, 200)
        self.token = json.loads(payload)["token"]

    def test_sb_m0_api_010_http_create_returns_202_and_location(self):
        self.login()
        app = self.server.app
        stream = Stream(Simulator(), app.project_id)
        stream.start()
        stream.start_recording(app.store)
        stream.step(32)
        dataset_id = stream.stop_recording()
        stream.stop()
        info = app.analysis.inspect(dataset_id)
        body = {
            "tool": "fft", "count": 32, "nfft": 32, "window": "hann", "remove_dc": True,
            "input": {
                "dataset_id": dataset_id, "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"], "manifest_hash": info["manifest_hash"],
            },
        }
        path = f"/api/v1/projects/{app.project_id}/analysis-runs"
        status, headers, payload = self.request(
            path, method="POST", body=body, headers={"Idempotency-Key": "http-analysis-key"},
        )
        self.assertEqual(status, 202, payload)
        accepted = json.loads(payload)
        self.assertEqual(accepted["status"], "queued")
        self.assertEqual(headers["Location"], f"/api/v1/tasks/{accepted['task_id']}")
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            status, _, task_payload = self.request(f"/api/v1/tasks/{accepted['task_id']}")
            task = json.loads(task_payload)
            if task["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.02)
        self.assertEqual(task["status"], "succeeded")
        status, content_headers, content = self.request(f"/api/v1/artifacts/{task['artifact_id']}/content")
        self.assertEqual(status, 200)
        self.assertEqual(content_headers["Content-Type"], "application/json")
        saved = json.loads(content)
        self.assertEqual(saved["tool"], "fft")
        self.assertEqual(saved["sources"][0]["manifest_hash"], info["manifest_hash"])
        self.assertGreater(saved["series_count"], 0)
        self.assertEqual(len(saved["bins"]), saved["series_count"])

    def test_delete_analysis_run_discards_history(self):
        self.login()
        app = self.server.app
        stream = Stream(Simulator(), app.project_id)
        stream.start()
        stream.start_recording(app.store)
        stream.step(32)
        dataset_id = stream.stop_recording()
        stream.stop()
        info = app.analysis.inspect(dataset_id)
        body = {
            "tool": "statistics", "count": 16, "variance_mode": "population",
            "input": {
                "dataset_id": dataset_id, "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"], "manifest_hash": info["manifest_hash"],
            },
        }
        status, headers, payload = self.request(
            f"/api/v1/projects/{app.project_id}/analysis-runs",
            method="POST", body=body, headers={"Idempotency-Key": "http-discard-key"},
        )
        self.assertEqual(status, 202, payload)
        accepted = json.loads(payload)
        deadline = time.monotonic() + 5
        task = None
        while time.monotonic() < deadline:
            status, _, task_payload = self.request(f"/api/v1/tasks/{accepted['task_id']}")
            task = json.loads(task_payload)
            if task["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.02)
        self.assertEqual(task["status"], "succeeded")
        status, _, payload = self.request(
            f"/api/v1/analysis-runs/{accepted['analysis_run_id']}", method="DELETE",
        )
        self.assertEqual(status, 200, payload)
        discarded = json.loads(payload)
        self.assertEqual(discarded["status"], "discarded")
        status, _, listed = self.request(f"/api/v1/projects/{app.project_id}/analysis-runs")
        self.assertEqual(status, 200)
        runs = json.loads(listed)
        self.assertFalse(any(run["analysis_run_id"] == accepted["analysis_run_id"] for run in runs))
