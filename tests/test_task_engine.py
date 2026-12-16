import json
import tempfile
import time
import unittest
from pathlib import Path
from uuid import uuid4

import dataset_prototype
from servobuddy.analysis_job import AnalysisJobs, JobError
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.task_engine import TaskEngine


class TaskEngineTests(unittest.TestCase):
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

    def analysis_body(self, info, *, count=16):
        return {
            "tool": "statistics", "count": count, "variance_mode": "population",
            "input": {
                "dataset_id": info["dataset_id"],
                "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"],
                "manifest_hash": info["manifest_hash"],
            },
        }

    def wait(self, task_id):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            task = self.jobs.get_task(task_id)
            if task["status"] in ("succeeded", "failed", "cancelled"):
                return task
            time.sleep(0.02)
        self.fail(task_id)

    def test_sb_m0_task_001_and_006_atomic_claim_and_state_machine(self):
        info = self.record()
        accepted = self.jobs.submit(self.analysis_body(info), "claim-key-0001")
        first = self.jobs.tasks.claim("worker-a")
        second = self.jobs.tasks.claim("worker-b")
        self.assertIsNotNone(first)
        self.assertIsNone(second)
        self.assertEqual(first["task"]["task_id"], accepted["task_id"])
        self.assertEqual(first["attempt_number"], 1)
        self.assertIsNotNone(first["lease_token"])
        current = self.jobs.get_task(accepted["task_id"])
        self.assertEqual(current["status"], "running")
        self.assertEqual(current["attempt"], 1)
        self.assertIsNotNone(current["lease"])
        self.assertEqual(current["lease"]["worker_id"], "worker-a")

    def test_sb_m0_task_005_late_lease_cannot_overwrite(self):
        info = self.record()
        accepted = self.jobs.submit(self.analysis_body(info), "fence-key-0001")
        first = self.jobs.tasks.claim("worker-old")
        # Expire and recover so a new attempt can be claimed.
        with self.jobs.tasks.connection() as connection, connection:
            connection.execute(
                "UPDATE tasks SET lease_expires_at='2000-01-01T00:00:00Z' WHERE task_id=?",
                (accepted["task_id"],),
            )
        self.jobs.tasks.recover_expired()
        second = self.jobs.tasks.claim("worker-new")
        self.assertEqual(second["attempt_number"], 2)
        with self.assertRaises(JobError) as late:
            self.jobs.tasks.complete(
                accepted["task_id"], first["attempt_number"], first["lease_token"], artifact_id=str(uuid4()),
            )
        self.assertEqual(late.exception.code, "LEASE_REJECTED")
        artifact = self.jobs.artifacts.commit(
            content=b'{"ok":true}', artifact_type="table", title="late",
            media_type="application/json", source_refs=[], generator={"name": "t", "version": "1"},
            task_id=accepted["task_id"], analysis_run_id=accepted["analysis_run_id"],
        )
        finished = self.jobs.tasks.complete(
            accepted["task_id"], second["attempt_number"], second["lease_token"],
            artifact_id=artifact["artifact_id"],
        )
        self.assertEqual(finished["status"], "succeeded")
        self.assertEqual(finished["attempt"], 2)

    def test_sb_m0_task_008_queued_cancel(self):
        info = self.record()
        accepted = self.jobs.submit(self.analysis_body(info), "cancel-key-0001")
        cancelled = self.jobs.cancel_task(accepted["task_id"])
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertTrue(cancelled["cancel_requested"])
        self.assertIsNone(self.jobs.tasks.claim("worker-a"))

    def test_sb_m0_art_003_and_report_from_analysis_artifact(self):
        info = self.record()
        analysis = self.jobs.submit(self.analysis_body(info), "report-analysis-01")
        self.jobs.start()
        finished = self.wait(analysis["task_id"])
        self.assertEqual(finished["status"], "succeeded")
        analysis_artifact = self.jobs.get_artifact(finished["artifact_id"])
        report = self.jobs.submit_report({
            "title": "Axis speed summary",
            "analysis_artifact_id": analysis_artifact["artifact_id"],
            "analysis_content_hash": analysis_artifact["content_hash"],
        }, "report-key-0001")
        self.assertEqual(report["task_type"], "artifact.create_report")
        done = self.wait(report["task_id"])
        self.assertEqual(done["status"], "succeeded")
        content, media = self.jobs.read_content(done["artifact_id"])
        payload = json.loads(content)
        self.assertEqual(media, "application/json")
        self.assertEqual(payload["sections"]["measurement"]["sources"][0]["manifest_hash"],
                         info["manifest_hash"])
        self.assertIn("mean", payload["sections"]["computed"]["metrics"])
        self.assertIsNone(payload["sections"]["notes"]["ai_interpretation"])
        events = {event["event_type"] for event in self.jobs.pending_events()}
        self.assertIn("task.succeeded", events)
        self.assertIn("artifact.created", events)

    def test_report_rejects_hash_mismatch(self):
        info = self.record()
        analysis = self.jobs.submit(self.analysis_body(info), "report-bad-hash-01")
        self.jobs.start()
        finished = self.wait(analysis["task_id"])
        with self.assertRaises(JobError) as error:
            self.jobs.submit_report({
                "title": "Bad",
                "analysis_artifact_id": finished["artifact_id"],
                "analysis_content_hash": "0" * 64,
            }, "report-bad-hash-02")
        self.assertEqual(error.exception.code, "REPORT_INPUT_INVALID")
