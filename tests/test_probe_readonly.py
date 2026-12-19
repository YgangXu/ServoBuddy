"""Read-only probe sampling without physical hardware."""

import json
import os
import tempfile
import time
import unittest
from pathlib import Path

from servobuddy.monitor_application import MonitorApplication
from servobuddy.probe_source import decode_sample, parse_sample_vars, validate_probe
from servobuddy.probes import list_probes
from servobuddy.var_value import transform_log, transform_sample


SPEED = "elf:0x404010:motor.speed"
CURRENT = "elf:0x404014:motor.current"
FLAGS = "elf:0x404018:motor.flags"


def fake_file(directory, memory=None):
    path = Path(directory) / "fake-probe.json"
    path.write_text(json.dumps({
        "kind": "STLINK",
        "serial": "FAKE123",
        "memory": memory or {
            "0x404010": "2a000000" + "00002040" + "0500",
        },
    }), encoding="utf-8")
    return path


class ProbeValueTests(unittest.TestCase):
    def test_decode_and_log_interpretation_follow_mcuviewer(self):
        self.assertEqual(decode_sample(bytes.fromhex("2a000000"), "int32_t"), 42)
        self.assertEqual(decode_sample(bytes.fromhex("feff"), "int16_t"), -2)
        self.assertAlmostEqual(decode_sample(bytes.fromhex("00002040"), "float"), 2.5)
        shifted = transform_sample(0x1234, {"type": "uint16_t", "config": {"shift": 4, "mask": "0x000F"}})
        self.assertEqual(shifted, 3)
        self.assertEqual(transform_sample(0x80, {"type": "uint8_t", "config": {"shift": 7, "mask": "0xFF"}}), 1)
        logged = transform_log(
            [{"name": "motor.flags", "type": "uint16_t", "config": {"shift": 0, "mask": "0x000F"}}],
            [0x15],
        )
        self.assertEqual(logged, [5])

    def test_hss_and_empty_sample_list_are_rejected(self):
        self.assertEqual(validate_probe({"kind": "JLINK", "serial": "FAKE123", "mode": "HSS", "swd_khz": 1000})["mode"], "HSS")
        with self.assertRaises(ValueError):
            validate_probe({"kind": "STLINK", "serial": "FAKE123", "mode": "HSS", "swd_khz": 1000})
        self.assertEqual(parse_sample_vars([]), [])

    def test_moving_average_matches_mcuviewer_window(self):
        from servobuddy.sampling_rate import MovingAverage
        average = MovingAverage(1000)
        value = 0.0
        for _ in range(1000):
            value = average.filter(0.001)
        self.assertAlmostEqual(value, 0.001)


class ProbeMonitorTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.fake = fake_file(self.directory)
        self.previous = os.environ.get("SERVOBUDDY_FAKE_PROBE")
        os.environ["SERVOBUDDY_FAKE_PROBE"] = str(self.fake)
        self.app = MonitorApplication(self.directory)
        self.addCleanup(self.close)

    def close(self):
        self.app.close()
        if self.previous is None:
            os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        else:
            os.environ["SERVOBUDDY_FAKE_PROBE"] = self.previous

    def wait_frame(self):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            frame = self.app.live_frame()
            if frame:
                return frame
            time.sleep(0.02)
        self.fail("probe stream produced no frame")

    def test_selected_serial_is_listed_and_start_reads_memory(self):
        self.assertEqual(list_probes("STLINK")["devices"], ["FAKE123"])
        self.assertEqual(list_probes("JLINK")["devices"], [])
        simulator = self.app.source.id
        self.app.connect()
        self.app.start_stream({
            "rate_hz": 50,
            "max_points": 200,
            "log": True,
            "log_directory": "logs",
            "probe": {"kind": "STLINK", "serial": "FAKE123", "swd_khz": 100, "mode": "NORMAL"},
            "sample_vars": [
                {"id": SPEED, "name": "motor.speed", "address": "0x404010", "size": 4, "type": "int32_t"},
                {"id": CURRENT, "name": "motor.current", "address": "0x404014", "size": 4, "type": "float"},
                {"id": FLAGS, "name": "motor.flags", "address": "0x404018", "size": 2, "type": "uint16_t"},
            ],
            "log_columns": [
                {"name": "motor.speed", "channel_id": SPEED},
                {"name": "motor.flags", "channel_id": FLAGS},
            ],
            "log_views": [
                {"id": SPEED, "name": "motor.speed", "type": "int32_t", "config": {}},
                {"id": FLAGS, "name": "motor.flags", "type": "uint16_t", "config": {"mask": "0x000F"}},
            ],
        })
        self.assertNotEqual(self.app.source.id, simulator)
        names = [item["name"] for item in self.app.variables()]
        self.assertEqual(names, ["motor.speed", "motor.current", "motor.flags"])
        self.wait_frame()
        self.assertGreater(self.app.status()["sampling_hz"], 0)
        _channels, _time, rows = self.app.live_samples(0, 1, ",".join([SPEED, CURRENT, FLAGS]))
        self.assertEqual(rows[0][0][0], 42)
        self.assertAlmostEqual(rows[0][1][0], 2.5)
        self.assertEqual(rows[0][2][0], 5)
        stream_id = self.app.stream.id
        self.app.stop_stream(stream_id)
        self.assertEqual(self.app.source.id, simulator)
        self.app.start_stream({
            "rate_hz": 50,
            "max_points": 200,
            "probe": {"kind": "STLINK", "serial": "FAKE123", "swd_khz": 100, "mode": "NORMAL"},
            "sample_vars": [],
        })
        self.wait_frame()
        self.assertEqual(self.app.variables(), [])
        self.app.stop_stream(self.app.stream.id)
        log = Path(self.directory) / "logs" / "logfile.csv"
        lines = log.read_text(encoding="utf-8").splitlines()
        self.assertEqual(lines[0], "time,motor.speed,motor.flags,")
        self.assertRegex(lines[1], r"^[0-9.]+,42\.000000,5\.000000,$")

    def test_read_failure_stops_and_keeps_reader_error(self):
        self.app.connect()
        self.app.start_stream({
            "rate_hz": 40,
            "probe": {"kind": "STLINK", "serial": "FAKE123", "swd_khz": 100, "mode": "NORMAL"},
            "sample_vars": [
                {"id": SPEED, "name": "motor.speed", "address": "0x500000", "size": 4, "type": "int32_t"},
            ],
        })
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and not self.app.error:
            time.sleep(0.02)
        self.assertEqual(self.app.status()["stream"], "stopped")
        self.assertIn("read failed", self.app.error)
        self.assertEqual(self.app.variables()[0]["source"], "Simulator")

    def test_missing_serial_keeps_simulator(self):
        os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        self.assertEqual(list_probes("STLINK")["devices"], [])
        self.app.connect()
        self.app.start_stream({"rate_hz": 40})
        self.wait_frame()
        self.assertEqual([item["name"] for item in self.app.variables()], ["speed", "current"])
        self.app.stop_stream(self.app.stream.id)

    def test_jlink_target_name_and_hss_read_fake_memory(self):
        path = Path(self.directory) / "fake-jlink.json"
        path.write_text(json.dumps({
            "kind": "JLINK", "serial": "FAKEJ", "target": "GD32G553",
            "memory": {"0x404010": "2a000000"},
        }), encoding="utf-8")
        os.environ["SERVOBUDDY_FAKE_PROBE"] = str(path)
        from servobuddy.probes import read_target_name
        named = read_target_name("JLINK", "FAKEJ")
        self.assertEqual(named["target"], "GD32G553")
        self.assertEqual(named["devices"], ["GD32G553"])
        self.app.connect()
        self.app.start_stream({
            "rate_hz": 40,
            "probe": {"kind": "JLINK", "serial": "FAKEJ", "swd_khz": 100, "mode": "HSS", "target": "GD32G553"},
            "sample_vars": [
                {"id": SPEED, "name": "motor.speed", "address": "0x404010", "size": 4, "type": "int32_t"},
            ],
        })
        frame = self.wait_frame()
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and frame["last_sample_index"] < 1:
            time.sleep(0.02)
            frame = self.app.live_frame() or frame
        _channels, _time, rows = self.app.live_samples(0, 1, SPEED)
        self.assertEqual(rows[0][0][0], 42)
        self.assertEqual(frame["sample_clock"], "probe")
        times = self.app.live_times(0, 2)
        self.assertEqual(times, [0, 25_000_000])
        self.app.stop_stream(self.app.stream.id)
        stopped = self.app.live_frame()
        self.assertEqual(stopped["sample_clock"], "probe")
        self.assertEqual(self.app.live_times(0, 2), [0, 25_000_000])
        channels, _time, stopped_rows = self.app.live_samples(0, 2, SPEED)
        self.assertEqual(channels, [SPEED])
        self.assertEqual([row[0][0] for row in stopped_rows], [42, 42])

    def test_hss_read_failure_stops_with_reader_error(self):
        path = Path(self.directory) / "fake-hss-fail.json"
        path.write_text(json.dumps({
            "kind": "JLINK", "serial": "FAKEJ", "hss_fail": True, "hss_threshold": 2,
            "memory": {"0x404010": "2a000000"},
        }), encoding="utf-8")
        os.environ["SERVOBUDDY_FAKE_PROBE"] = str(path)
        self.app.connect()
        self.app.start_stream({
            "rate_hz": 40,
            "probe": {"kind": "JLINK", "serial": "FAKEJ", "swd_khz": 100, "mode": "HSS"},
            "sample_vars": [
                {"id": SPEED, "name": "motor.speed", "address": "0x404010", "size": 4, "type": "int32_t"},
            ],
        })
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and not self.app.error:
            time.sleep(0.02)
        self.assertEqual(self.app.error, "Error reading HSS data!")
        self.assertEqual(self.app.status()["stream"], "stopped")
