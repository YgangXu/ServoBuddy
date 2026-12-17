"""SSE Ticket, reconnect cursor, and Task list coverage (TASK-005)."""

from __future__ import annotations

import json
import re
import shutil
import socket
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path

from servobuddy.data_engine import Simulator, Stream
from servobuddy.web_server import Server


class SseAndTaskCenterHttpTests(unittest.TestCase):
    def setUp(self):
        # Manual cleanup: Windows can keep analysis.sqlite locked briefly after close.
        self._workspace = Path(tempfile.mkdtemp(prefix="servobuddy-sse-"))
        self.server = Server(0, str(self._workspace))
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self._cleanup_workspace)
        self.addCleanup(self.close, thread)
        self.token = None

    def close(self, thread):
        self.server.shutdown()
        thread.join(timeout=5)
        self.server.server_close()

    def _cleanup_workspace(self):
        for _ in range(20):
            try:
                shutil.rmtree(self._workspace)
                return
            except OSError:
                time.sleep(0.05)
        shutil.rmtree(self._workspace, ignore_errors=True)

    def request(self, path, *, method="GET", body=None, headers=None, timeout=5):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=timeout)
        request_headers = {"Origin": self.server.origin}
        if self.token:
            request_headers["Authorization"] = f"Bearer {self.token}"
        if body is not None:
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        try:
            connection.request(method, path, json.dumps(body) if body is not None else None, request_headers)
            response = connection.getresponse()
            payload = response.read()
            headers_out = dict(response.getheaders())
            status = response.status
            return status, headers_out, payload
        finally:
            connection.close()

    def open_stream(self, *, ticket, last_event_id=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        headers = {
            "Origin": self.server.origin,
            "Authorization": f"Bearer {self.token}",
            "Accept": "text/event-stream",
            "X-Event-Ticket": ticket,
        }
        if last_event_id is not None:
            headers["Last-Event-ID"] = str(last_event_id)
        connection.request("GET", "/api/v1/events/stream", headers=headers)
        response = connection.getresponse()
        return connection, response

    def drain_stream(self, connection, response, *, needle=None, timeout=3.0):
        deadline = time.monotonic() + timeout
        chunks = []
        response.fp.raw._sock.settimeout(0.2)
        while time.monotonic() < deadline:
            try:
                chunk = response.fp.read1(8192)
            except (TimeoutError, socket.timeout, OSError):
                chunk = b""
            if chunk:
                chunks.append(chunk)
                text = b"".join(chunks)
                if needle and needle.encode() in text:
                    connection.close()
                    return text.decode(errors="ignore")
            else:
                time.sleep(0.02)
        connection.close()
        return b"".join(chunks).decode(errors="ignore")

    def login(self):
        status, _, page = self.request("/")
        self.assertEqual(status, 200)
        token = re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', page)[1].decode()
        status, _, payload = self.request(
            "/api/v1/session/exchange", method="POST", body={"bootstrap_token": token},
        )
        self.assertEqual(status, 200)
        self.token = json.loads(payload)["token"]

    def record_dataset(self, samples=32):
        app = self.server.app
        stream = Stream(Simulator(), app.project_id)
        stream.start()
        stream.start_recording(app.store)
        stream.step(samples)
        dataset_id = stream.stop_recording()
        stream.stop()
        return dataset_id, app.analysis.inspect(dataset_id)

    def submit_fft(self, info, key="sse-fft-key"):
        body = {
            "tool": "fft", "count": 32, "nfft": 32, "window": "hann", "remove_dc": True,
            "input": {
                "dataset_id": info["dataset_id"], "channel_id": info["channels"][0]["channel_id"],
                "first": info["first"], "manifest_hash": info["manifest_hash"],
            },
        }
        path = f"/api/v1/projects/{self.server.app.project_id}/analysis-runs"
        status, _, payload = self.request(
            path, method="POST", body=body, headers={"Idempotency-Key": key},
        )
        self.assertEqual(status, 202, payload)
        return json.loads(payload)

    def wait_task(self, task_id, timeout=5):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            status, _, payload = self.request(f"/api/v1/tasks/{task_id}")
            task = json.loads(payload)
            if task["status"] in ("succeeded", "failed", "cancelled"):
                return task
            time.sleep(0.02)
        self.fail(f"Task {task_id} did not finish")

    def issue_ticket(self):
        status, _, payload = self.request("/api/v1/events/tickets", method="POST", body={})
        self.assertEqual(status, 200, payload)
        return json.loads(payload)["ticket"]

    def test_sb_m0_api_012_and_sec_004_ticket_is_single_use_and_bound(self):
        self.login()
        ticket = self.issue_ticket()
        connection, response = self.open_stream(ticket=ticket)
        try:
            self.assertEqual(response.status, 200)
            self.assertIn("text/event-stream", response.getheader("Content-Type", ""))
        finally:
            connection.close()

        status, _, payload = self.request(
            "/api/v1/events/stream",
            headers={"X-Event-Ticket": ticket, "Accept": "text/event-stream"},
        )
        self.assertEqual(status, 401, payload)
        self.assertEqual(json.loads(payload)["error"]["code"], "SSE_TICKET_INVALID")

        foreign = self.issue_ticket()
        status, _, page = self.request("/")
        bootstrap = re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', page)[1].decode()
        status, _, second = self.request(
            "/api/v1/session/exchange", method="POST", body={"bootstrap_token": bootstrap},
        )
        second_token = json.loads(second)["token"]
        old = self.token
        self.token = second_token
        status, _, payload = self.request(
            "/api/v1/events/stream",
            headers={"X-Event-Ticket": foreign, "Accept": "text/event-stream"},
        )
        self.token = old
        self.assertEqual(status, 403, payload)
        self.assertEqual(json.loads(payload)["error"]["code"], "SSE_TICKET_SCOPE")

    def test_sb_m0_api_008_last_event_id_replay_and_cursor_expired(self):
        self.login()
        _, info = self.record_dataset()
        accepted = self.submit_fft(info, key="sse-replay-key")
        task = self.wait_task(accepted["task_id"])
        self.assertEqual(task["status"], "succeeded")

        ticket = self.issue_ticket()
        connection, response = self.open_stream(ticket=ticket, last_event_id=0)
        self.assertEqual(response.status, 200)
        text = self.drain_stream(connection, response, needle="task.succeeded", timeout=3)
        self.assertIn("task.succeeded", text)
        self.assertIn("artifact.created", text)
        self.assertIn('"event_id"', text)
        self.assertNotIn('"bins"', text)

        with self.server.app.jobs.tasks.connection() as db, db:
            db.execute("DELETE FROM outbox WHERE seq <= 2")
        ticket = self.issue_ticket()
        status, _, payload = self.request(
            "/api/v1/events/stream",
            headers={"X-Event-Ticket": ticket, "Accept": "text/event-stream", "Last-Event-ID": "1"},
        )
        self.assertEqual(status, 409, payload)
        self.assertEqual(json.loads(payload)["error"]["code"], "EVENT_CURSOR_EXPIRED")

    def test_sb_m0_ui_007_task_list_matches_finished_task(self):
        self.login()
        _, info = self.record_dataset()
        accepted = self.submit_fft(info, key="task-list-key")
        task = self.wait_task(accepted["task_id"])
        status, _, payload = self.request("/api/v1/tasks?limit=20")
        self.assertEqual(status, 200, payload)
        page = json.loads(payload)
        found = next(item for item in page["items"] if item["task_id"] == task["task_id"])
        self.assertEqual(found["status"], "succeeded")
        self.assertIsNone(found["progress"])
        self.assertFalse(found["supports_cancel"])


if __name__ == "__main__":
    unittest.main()
