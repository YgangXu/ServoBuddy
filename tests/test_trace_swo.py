"""SWO decode and fake Trace Viewer acquisition."""

import json
import os
import tempfile
import time
import unittest
from pathlib import Path

from servobuddy.swo_decode import SwoDecoder, encode_sources
from servobuddy.trace_application import TraceApplication, interpret


class SwoDecodeTests(unittest.TestCase):
    def test_decoder_keeps_channel_value_across_timestamp(self):
        decoder = SwoDecoder()
        first = decoder.feed(encode_sources([(0, 42), (1, 7)], timestamp=1))
        second = decoder.feed(encode_sources([(0, 43)], timestamp=1))
        self.assertEqual(first[0][0][0], 42)
        self.assertEqual(first[0][0][1], 7)
        self.assertEqual(second[0][0][0], 43)
        self.assertEqual(second[0][0][1], 7)

    def test_digital_and_analog_interpretation_follow_mcuviewer(self):
        self.assertEqual(interpret(0xAA, "digital", "uint32_t"), 1.0)
        self.assertEqual(interpret(0x2A, "digital", "uint32_t"), 0.0)
        self.assertEqual(interpret(0xFFFFFFFE, "analog", "int32_t"), -2.0)
        self.assertAlmostEqual(interpret(0x40200000, "analog", "float"), 2.5)


class FakeTraceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        path = Path(self.directory.name) / "fake-trace.json"
        path.write_text(json.dumps({
            "kind": "JLINK", "serial": "FAKEJ", "target": "GD32G553",
            "swo_channels": {"0": [0xAA, 0x2A]},
        }), encoding="utf-8")
        self.previous = os.environ.get("SERVOBUDDY_FAKE_PROBE")
        os.environ["SERVOBUDDY_FAKE_PROBE"] = str(path)
        self.trace = TraceApplication(self.directory.name)

    def tearDown(self):
        self.trace.stop()
        if self.previous is None:
            os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        else:
            os.environ["SERVOBUDDY_FAKE_PROBE"] = self.previous
        self.directory.cleanup()

    def test_fake_swo_start_records_channel_samples(self):
        self.trace.start({
            "probe": {"kind": "JLINK", "serial": "FAKEJ", "swd_khz": 1000, "mode": "NORMAL", "target": "GD32G553"},
            "core_khz": 160000,
            "prescaler": 10,
            "trigger_channel": -1,
            "trigger_level": 0.9,
            "channels": [True] + [False] * 9,
            "channel_views": [{"domain": "digital", "type": "uint32_t"}] * 10,
        })
        deadline = time.monotonic() + 2
        status = self.trace.status()
        while time.monotonic() < deadline and len(status["times"]) < 2:
            time.sleep(0.02)
            status = self.trace.status()
        self.trace.stop()
        self.assertGreaterEqual(len(status["times"]), 2)
        self.assertIn(status["channels"][0]["points"][0], (0xAA, 0x2A))
        self.assertGreater(status["indicators"]["frames_total"], 0)

    def test_trigger_stops_after_ninety_percent(self):
        self.trace.start({
            "probe": {"kind": "JLINK", "serial": "FAKEJ", "swd_khz": 1000, "mode": "NORMAL", "target": "GD32G553"},
            "core_khz": 160000,
            "prescaler": 10,
            "max_points": 100,
            "trigger_channel": 0,
            "trigger_level": 0.9,
            "channels": [True] + [False] * 9,
            "channel_views": [{"domain": "digital", "type": "uint32_t"}] * 10,
        })
        deadline = time.monotonic() + 3
        status = self.trace.status()
        while time.monotonic() < deadline and status["state"] == "running":
            time.sleep(0.02)
            status = self.trace.status()
        self.assertEqual(status["state"], "stopped")
        self.assertGreaterEqual(len(status["times"]), 90)

    def test_missing_library_fails_without_fake_samples(self):
        os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        with self.assertRaises(ValueError):
            self.trace.start({
                "probe": {"kind": "JLINK", "serial": "123456", "swd_khz": 1000, "mode": "NORMAL"},
                "channels": [True] + [False] * 9,
            })
        self.assertEqual(self.trace.status()["times"], [])

    def test_stlink_without_probe_fails_closed(self):
        os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        with self.assertRaises(ValueError) as raised:
            self.trace.start({
                "probe": {"kind": "STLINK", "serial": "ABC123", "swd_khz": 1000, "mode": "NORMAL"},
                "channels": [True] + [False] * 9,
            })
        self.assertTrue(str(raised.exception))
        self.assertEqual(self.trace.status()["times"], [])
