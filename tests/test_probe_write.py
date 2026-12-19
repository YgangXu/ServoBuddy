"""Probe writes, erase, and download against the fake probe."""

import base64
import json
import os
import tempfile
import time
import unittest
from pathlib import Path

from servobuddy.monitor_application import MonitorApplication
from servobuddy.var_value import raw_from_double


SPEED = "elf:0x404010:motor.speed"


class RawWriteTests(unittest.TestCase):
    def test_raw_from_double_matches_mcuviewer(self):
        self.assertEqual(raw_from_double(42, "int32_t", 4), bytes.fromhex("2a000000"))
        self.assertEqual(raw_from_double(-2, "int16_t", 2), bytes.fromhex("feff"))
        self.assertEqual(raw_from_double(2.5, "float", 4), bytes.fromhex("00002040"))
        self.assertEqual(raw_from_double(300, "uint8_t", 1), bytes.fromhex("2c"))
        raw = raw_from_double(0.5, "uint16_t", 2, {"highLevel": "unsigned fixed point", "fractionalBits": 15}, 1)
        self.assertEqual(raw, bytes.fromhex("0040"))


class ProbeWriteTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(self.directory) / "fake-probe.json"
        path.write_text(json.dumps({
            "kind": "STLINK",
            "serial": "FAKE123",
            "memory": {"0x404010": "2a000000"},
        }), encoding="utf-8")
        self.previous = os.environ.get("SERVOBUDDY_FAKE_PROBE")
        os.environ["SERVOBUDDY_FAKE_PROBE"] = str(path)
        self.app = MonitorApplication(self.directory)
        self.addCleanup(self.close)

    def close(self):
        self.app.close()
        if self.previous is None:
            os.environ.pop("SERVOBUDDY_FAKE_PROBE", None)
        else:
            os.environ["SERVOBUDDY_FAKE_PROBE"] = self.previous

    def start_probe(self):
        self.app.connect()
        self.app.start_stream({
            "rate_hz": 40,
            "probe": {"kind": "STLINK", "serial": "FAKE123", "swd_khz": 100, "mode": "NORMAL"},
            "sample_vars": [
                {"id": SPEED, "name": "motor.speed", "address": "0x404010", "size": 4, "type": "int32_t"},
            ],
        })
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            if self.app.live_frame():
                return
            time.sleep(0.02)
        self.fail("probe stream produced no frame")

    def test_simulator_write_updates_running_samples(self):
        self.app.connect()
        with self.assertRaises(ValueError):
            self.app.write_series({"address": "0x20001000", "value": 7})
        self.app.start_stream({"rate_hz": 40})
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            if self.app.live_frame():
                break
            time.sleep(0.02)
        else:
            self.fail("simulator stream produced no frame")
        written = self.app.write_series({"address": "0x20001000", "value": 7})
        self.assertTrue(written["written"])
        speed = self.app.variables()[0]["id"]
        seen = None
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            frame = self.app.live_frame() or {}
            last = int(frame.get("last_sample_index") or 0)
            _channels, _time, rows = self.app.live_samples(last, 1, speed)
            if rows:
                seen = rows[-1][0][0]
                if seen == 7:
                    break
            time.sleep(0.02)
        self.assertEqual(seen, 7)
        self.app.stop_stream(self.app.stream.id)
        with self.assertRaises(ValueError):
            self.app.write_series({"address": "0x20001000", "value": 9})

    def test_write_requires_running_probe_and_updates_memory(self):
        self.app.connect()
        with self.assertRaises(ValueError):
            self.app.write_series({"address": "0x404010", "value": 7})
        self.start_probe()
        written = self.app.write_series({"address": "0x404010", "value": 7})
        self.assertTrue(written["written"])
        deadline = time.monotonic() + 2
        seen = None
        while time.monotonic() < deadline:
            frame = self.app.live_frame() or {}
            last = int(frame.get("last_sample_index") or 0)
            _channels, _time, rows = self.app.live_samples(last, 1, SPEED)
            if rows:
                seen = rows[-1][0][0]
                if seen == 7:
                    break
            time.sleep(0.02)
        self.assertEqual(seen, 7)
        self.app.stop_stream(self.app.stream.id)
        with self.assertRaises(ValueError):
            self.app.write_series({"address": "0x404010", "value": 9})

    def test_erase_and_download_require_stop_and_stay_in_workspace(self):
        probe = {"kind": "STLINK", "serial": "FAKE123", "swd_khz": 100, "mode": "NORMAL"}
        self.start_probe()
        with self.assertRaises(ValueError):
            self.app.erase_flash({"probe": probe})
        self.app.stop_stream(self.app.stream.id)
        erased = self.app.erase_flash({"probe": probe})
        self.assertEqual(erased["action"], "erase")
        downloaded = self.app.download_flash({
            "probe": probe,
            "name": "app.bin",
            "content_base64": base64.b64encode(b"\x01\x02\x03\x04").decode(),
            "address": "0x08000000",
        })
        self.assertEqual(downloaded["bytes"], 4)
        stored = Path(self.directory) / "firmware" / "app.bin"
        self.assertEqual(stored.read_bytes(), b"\x01\x02\x03\x04")
        with self.assertRaises(ValueError):
            self.app.download_flash({
                "probe": probe,
                "name": "../escape.bin",
                "content_base64": base64.b64encode(b"\x00").decode(),
            })
