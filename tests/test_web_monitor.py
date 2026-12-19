import json
import re
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from struct import iter_unpack

import dataset_prototype
from servobuddy.display import DisplayHistory, display_frame, WINDOW
from servobuddy.web_server import Server


class DisplayFrameTests(unittest.TestCase):
    def test_sb_m0_mon_001_multichannel_envelope_preserves_transients(self):
        rows = [(i, i * 1000, ((999 if i == 37 else 0, 0), (-800 if i == 73 else 0, 0)))
                for i in range(1024)]
        meta, channels = display_frame("stream", 1, ("a", "b"), rows, "reference")
        self.assertEqual((meta["first_sample_index"], meta["last_sample_index"]), (0, 1023))
        self.assertEqual(meta["time_end_ns"], 1023000)
        self.assertEqual(meta["decimation"]["display_points"], 128)
        self.assertEqual(max(p["max"] for p in channels[0]["points"]), 999)
        self.assertEqual(min(p["min"] for p in channels[1]["points"]), -800)

    def test_sb_m0_mon_003_overflow_retains_latest_window(self):
        history = DisplayHistory()
        for offset in (0, WINDOW):
            history.append([(index, index, ((1, 0),)) for index in range(offset, offset + WINDOW)])
        sequence, samples = history.snapshot()
        self.assertEqual((sequence, len(samples), samples[0][0]), (2, WINDOW, WINDOW))
        self.assertEqual(history.coalesced_samples, WINDOW)


    def test_ring_matches_linear_history_with_wrap_gaps_and_large_batches(self):
        history = DisplayHistory()
        expected = []
        cursor = 0
        for sequence, count in enumerate((1, WINDOW - 4, 7, 11, WINDOW + 13, 3), 1):
            cursor += 2
            rows = [(i, i * 1000, ((i, 0),)) for i in range(cursor, cursor + count)]
            previous = tuple(expected[-WINDOW:])
            frozen = history.snapshot()[1]
            history.append(rows)
            expected.extend(rows)
            cursor += count
            seq, snapshot = history.snapshot()
            self.assertEqual(seq, sequence)
            self.assertEqual(frozen, previous)
            self.assertEqual(snapshot, tuple(expected[-WINDOW:]))
            self.assertIs(snapshot, history.snapshot()[1])
            self.assertEqual(history.coalesced_samples, max(0, len(expected) - WINDOW))
            for row in (snapshot[0], snapshot[len(snapshot) // 2], snapshot[-1]):
                self.assertEqual(history.exact(row[0]), row)
            self.assertIsNone(history.exact(rows[0][0] - 1))
            self.assertIsNone(history.exact(snapshot[0][0] - 1))
            self.assertIsNone(history.exact(cursor))


class LocalHTTPMonitorTests(unittest.TestCase):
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
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        request_headers = {"Origin": self.server.origin}
        if self.token:
            request_headers["Authorization"] = f"Bearer {self.token}"
        if body is not None:
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        try:
            connection.request(method, path, json.dumps(body) if body is not None else None,
                               request_headers)
            response = connection.getresponse()
            payload = response.read()
            return response.status, dict(response.getheaders()), payload
        finally:
            connection.close()

    def json(self, path, method="GET", body=None, expected=200, headers=None):
        status, _, payload = self.request(path, method=method, body=body, headers=headers)
        self.assertEqual(status, expected, payload)
        return json.loads(payload)

    def login(self):
        status, _, page = self.request("/")
        self.assertEqual(status, 200)
        token = re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', page)[1].decode()
        result = self.json("/api/v1/session/exchange", "POST", {"bootstrap_token": token})
        self.token = result["token"]
        return token

    def wait_for(self, operation, predicate):
        end = time.monotonic() + 4
        while time.monotonic() < end:
            result = operation()
            if predicate(result):
                return result
            time.sleep(.02)
        self.fail("Monitor state did not advance")

    def test_sb_m0_mon_002_recording_survives_disconnected_clients_and_replays(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        datasets = f"/api/v1/projects/{status['project_id']}/datasets"
        self.json(source + "/connect", "POST")
        self.json(source + "/streams", "POST")
        status = self.json(datasets, "POST")
        dataset_id = status["dataset_id"]
        frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        # Release the client while the producer and writer keep running.
        self.token = None
        self.login()
        self.wait_for(lambda: self.json("/api/v1/monitor/status"),
                      lambda result: result["display"]["evicted_samples"] > 0)
        self.wait_for(lambda: self.json("/api/v1/monitor/frame"),
                      lambda result: result and result["last_sample_index"] > frame["last_sample_index"])
        self.assertEqual(self.json("/api/v1/monitor/status")["dataset_id"], dataset_id)
        self.assertEqual(len(self.json(f"/api/v1/monitor/buffers/{frame['values_ref']}")), 2)
        dataset = f"/api/v1/datasets/{dataset_id}"
        self.json(dataset + "/stop", "POST")
        self.assertEqual(self.json("/api/v1/monitor/status")["stream"], "streaming")
        meta = self.json(dataset)
        first = meta["first"]
        replay = self.json(f"{dataset}/display?first={first}&count=4")
        self.assertEqual(replay["first_sample_index"], first)
        status, headers, binary = self.request(f"{dataset}/samples?from_sample_index={first}&sample_count=1")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/vnd.servobuddy.samples-v0")
        exact = self.json(f"{dataset}/cursor?index={first}")
        self.assertEqual([list(pair) for pair in iter_unpack("<fB", binary)], exact[2])
        self.assertEqual(self.json(f"{dataset}/display?first={first}&count=99999", expected=422)
                         ["error"]["code"], "REQUEST_REJECTED")
        self.json(f"/api/v1/streams/{frame['stream_id']}/stop", "POST")

    def test_slow_display_reader_does_not_stall_recording_or_grow_history(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        datasets = f"/api/v1/projects/{status['project_id']}/datasets"
        self.json(source + "/connect", "POST")
        self.json(source + "/streams", "POST")
        started = self.json(datasets, "POST")
        dataset_id = started["dataset_id"]
        frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        # Status does not consume display frames. Wait until the window evicts,
        # instead of assuming a fixed wall-clock rate.
        # Eviction can be observed on the same tick the window first fills.
        # Keep sampling until the history has actually slid, so the recording
        # span is past one window before it is finalized.
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            display = self.json("/api/v1/monitor/status")["display"]
            live = self.json("/api/v1/monitor/frame")
            if display["evicted_samples"] > 0 and live and live["first_sample_index"] > 0:
                break
            time.sleep(0.05)
        else:
            self.fail("display history did not evict while the reader was idle")
        self.json(f"/api/v1/datasets/{dataset_id}/stop", "POST")
        meta = self.json(f"/api/v1/datasets/{dataset_id}")
        self.assertGreater(meta["end"] - meta["first"], WINDOW)
        again = self.json("/api/v1/monitor/frame")
        self.assertEqual(again["decimation"]["source_samples"], WINDOW)
        self.assertLessEqual(again["decimation"]["display_points"], 128)
        self.assertLess(again["last_sample_index"] - again["first_sample_index"], WINDOW)
        self.assertGreater(again["last_sample_index"], frame["last_sample_index"])
        display = self.json("/api/v1/monitor/status")["display"]
        self.assertGreater(display["evicted_samples"], 0)
        self.assertIn("dropped_batches", display)
        payload = json.dumps(again).encode()
        self.assertLess(len(payload), 96 * 1024)
        self.json(f"/api/v1/streams/{again['stream_id']}/stop", "POST")

    def test_ignoring_display_frames_leaves_recording_and_stream_running(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        datasets = f"/api/v1/projects/{status['project_id']}/datasets"
        self.json(source + "/connect", "POST")
        started = self.json(source + "/streams", "POST")
        again = self.json(source + "/streams", "POST")
        self.assertEqual(again["stream_id"], started["stream_id"])
        self.assertEqual(again["stream"], "streaming")
        recorded = self.json(datasets, "POST")
        dataset_id = recorded["dataset_id"]
        frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        # Pause and unsubscribe are client-side: the server only sees no further frame reads.
        deadline = time.monotonic() + 0.6
        while time.monotonic() < deadline:
            snap = self.json("/api/v1/monitor/status")
            self.assertEqual(snap["stream"], "streaming")
            self.assertEqual(snap["recording"], "recording")
            self.assertEqual(snap["dataset_id"], dataset_id)
            time.sleep(0.05)
        self.json(f"/api/v1/datasets/{dataset_id}/stop", "POST")
        meta = self.json(f"/api/v1/datasets/{dataset_id}")
        self.assertGreater(meta["end"] - 1, frame["last_sample_index"])
        self.assertEqual(self.json("/api/v1/monitor/status")["stream"], "streaming")
        self.json(f"/api/v1/streams/{started['stream_id']}/stop", "POST")

    def test_stop_acquisition_finalizes_dataset_without_halt_or_a_second_stream(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        datasets = f"/api/v1/projects/{status['project_id']}/datasets"
        self.json(source + "/connect", "POST")
        started = self.json(source + "/streams", "POST")
        self.assertEqual(self.json(source + "/streams", "POST")["stream_id"], started["stream_id"])
        recorded = self.json(datasets, "POST")
        dataset_id = recorded["dataset_id"]
        self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        stopped = self.json(f"/api/v1/streams/{started['stream_id']}/stop", "POST")
        self.assertEqual(stopped["stream"], "stopped")
        self.assertEqual(stopped["recording"], "idle")
        self.assertNotIn("halt", json.dumps(stopped).lower())
        self.json("/api/v1/debug/halt", "POST", expected=404)
        meta = self.json(f"/api/v1/datasets/{dataset_id}")
        self.assertGreater(meta["end"], meta["first"])
        self.assertEqual(len(meta["channels"]), 2)
        self.json(f"/api/v1/datasets/{dataset_id}/cursor?index={meta['first']}")
        self.json(f"/api/v1/datasets/{dataset_id}/cursor?index={meta['end'] - 1}")
        window = min(meta["end"] - meta["first"], WINDOW)
        replay = self.json(f"/api/v1/datasets/{dataset_id}/display?first={meta['first']}&count={window}")
        self.assertEqual(replay["first_sample_index"], meta["first"])
        self.assertEqual(len(replay["channel_ids"]), 2)
        restarted = self.json(source + "/streams", "POST")
        self.assertNotEqual(restarted["stream_id"], started["stream_id"])
        self.assertEqual(restarted["stream"], "streaming")
        self.json(f"/api/v1/streams/{restarted['stream_id']}/stop", "POST")

    def test_display_choice_does_not_narrow_the_recorded_batch(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        datasets = f"/api/v1/projects/{status['project_id']}/datasets"
        variables = self.json(source + "/variables")
        self.assertEqual(
            [(item["name"], item["unit"], item["source"], item["address"], item["type"]) for item in variables],
            [("speed", "rad/s", "Simulator", "0x20001000", "float"),
             ("current", "A", "Simulator", "0x20001004", "float")],
        )
        self.assertNotIn("elf", json.dumps(variables).lower())
        rejected = self.json(datasets, "POST", {"channel_ids": ["speed"]}, expected=422)
        self.assertEqual(rejected["error"]["message"], "请先开始数据流")
        self.json(source + "/connect", "POST")
        started = self.json(source + "/streams", "POST")
        for requested in (["speed"], ["current"]):
            recorded = self.json(datasets, "POST", {"channel_ids": requested})
            dataset_id = recorded["dataset_id"]
            self.assertEqual(recorded["recording"], "recording")
            self.assertEqual(recorded["stream"], "streaming")
            frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
            self.wait_for(
                lambda: self.json("/api/v1/monitor/frame"),
                lambda result: result and result["last_sample_index"] > frame["last_sample_index"],
            )
            finished = self.json(f"/api/v1/datasets/{dataset_id}/stop", "POST")
            self.assertEqual(finished["recording"], "idle")
            self.assertEqual(finished["stream"], "streaming")
            meta = self.json(f"/api/v1/datasets/{dataset_id}")
            self.assertEqual([channel["name"] for channel in meta["channels"]], ["speed", "current"])
            self.assertEqual(
                [channel["channel_id"] for channel in meta["channels"]],
                [item["id"] for item in variables],
            )
        self.json(f"/api/v1/streams/{started['stream_id']}/stop", "POST")

    def test_viewer_acquisition_settings_change_rate_window_and_log(self):
        self.login()
        status = self.json("/api/v1/monitor/status")
        source = f"/api/v1/datasources/{status['source_id']}"
        self.json(source + "/connect", "POST")
        self.assertEqual(self.json("/api/v1/probes?kind=STLINK")["devices"], [])
        started = self.json(source + "/streams", "POST", {
            "rate_hz": 200, "max_points": 400, "log": True, "log_directory": "logs",
        })
        self.assertEqual(started["rate_hz"], 200)
        self.assertEqual(started["max_points"], 400)
        frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        self.assertLessEqual(frame["last_sample_index"] - frame["first_sample_index"] + 1, 400)
        self.json(f"/api/v1/streams/{started['stream_id']}/stop", "POST")
        log = self.server.app.store.workspace / "logs" / "logfile.csv"
        self.assertTrue(log.is_file())
        self.assertEqual(log.read_text(encoding="utf-8").splitlines()[0], "time,speed,current")
        self.json(source + "/streams", "POST", {"log": True, "log_directory": "../outside"}, expected=422)
        started = self.json(source + "/streams", "POST", {
            "log": True, "log_directory": "logs",
            "log_columns": [{"name": "current", "channel_id": "current"}, {"name": "motor.speed", "channel_id": ""}],
        })
        frame = self.wait_for(lambda: self.json("/api/v1/monitor/frame"), bool)
        self.json(f"/api/v1/streams/{started['stream_id']}/stop", "POST")
        text = log.read_text(encoding="utf-8")
        self.assertEqual(text.splitlines()[0], "time,current,motor.speed")
        self.assertRegex(text.splitlines()[1], r"^[0-9.]+,-?[0-9.]+,0\.000000$")

    def test_sb_m0_sec_001_and_002_local_session_and_origin(self):
        self.json("/api/v1/monitor/status", expected=401)
        bootstrap = self.login()
        self.json("/api/v1/session/exchange", "POST", {"bootstrap_token": bootstrap}, expected=401)
        self.json("/api/v1/monitor/status", headers={"Host": "example.invalid"})
        self.json("/api/v1/monitor/status", headers={"Origin": "http://example.invalid"})
        self.json("/api/v1/monitor/unknown", expected=404)
