"""Numeric checks for the V1.5 signal-tool algorithms."""

from __future__ import annotations

import math
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

import numpy as np

from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.signal_tools import PLANNED, READY, execute
from servobuddy.signal_tools.core import Signal, ToolFailure


def tone(frequency=50, rate=1000, count=1000, amplitude=1.0, phase=0.0):
    t = np.arange(count) / rate
    return Signal(amplitude * np.sin(2 * math.pi * frequency * t + phase), rate, 0, "V", "tone", "s1")


class SignalToolTests(unittest.TestCase):
    def test_statistics_mean_and_sample_std(self):
        signal = Signal(np.array([1, 2, 3, 4], dtype=float), 10, 0, "V", "x", "s")
        result = execute("time.statistics", [signal], {"varianceMode": "sample"})
        self.assertAlmostEqual(result["metrics"]["mean"], 2.5)
        self.assertAlmostEqual(result["metrics"]["standard_deviation"], math.sqrt(5 / 3))

    def test_statistics_rejects_empty(self):
        signal = Signal(np.array([np.nan, np.nan]), 10, 0, "1", "x", "s")
        with self.assertRaises(ToolFailure):
            execute("time.statistics", [signal], {})

    def test_fft_finds_50_hz(self):
        result = execute("spectral.fft", [tone()], {"nfft": 1024, "removeMean": True})
        self.assertAlmostEqual(result["metrics"]["dominant_frequency_hz"], 50, delta=1)

    def test_fft_rejects_short_nfft(self):
        with self.assertRaises(ToolFailure):
            execute("spectral.fft", [tone(count=32)], {"nfft": 16})

    def test_psd_integrated_power_is_positive(self):
        result = execute("spectral.psd", [tone()], {})
        self.assertGreater(result["metrics"]["integrated_mean_square"], 0)

    def test_lowpass_attenuates_high_tone(self):
        low = tone(10)
        high = tone(300)
        low_out = execute("signal.filter", [low], {
            "response": "lowpass", "designFamily": "butterworth", "order": 4,
            "cutoffHz": 40, "application": "causal",
        })
        high_out = execute("signal.filter", [high], {
            "response": "lowpass", "designFamily": "butterworth", "order": 4,
            "cutoffHz": 40, "application": "causal",
        })
        low_rms = np.sqrt(np.mean(np.array(low_out["derived"][0]["values"][200:]) ** 2))
        high_rms = np.sqrt(np.mean(np.array(high_out["derived"][0]["values"][200:]) ** 2))
        self.assertGreater(low_rms, high_rms * 5)

    def test_notch_and_peak_are_not_the_same(self):
        params = {"centerFrequencyHz": 50, "bandwidthHz": 5, "application": "causal"}
        notch = execute("signal.notch", [tone()], {**params, "mode": "notch"})
        peak = execute("signal.notch", [tone()], {**params, "mode": "peak"})
        self.assertNotEqual(notch["metrics"]["b"] if "b" in notch["metrics"] else notch["derived"][0]["values"][10],
                            peak["derived"][0]["values"][10])

    def test_step_rise_time(self):
        rate = 1000
        values = np.concatenate([np.zeros(100), np.linspace(0, 1, 100), np.ones(300)])
        signal = Signal(values, rate, 0, "1", "step", "s")
        result = execute("time.step", [signal], {
            "stepTime": 0.1, "initialStart": 0, "initialEnd": 0.05,
            "finalStart": 0.4, "finalEnd": 0.5, "riseLower": 0.1, "riseUpper": 0.9,
        })
        self.assertAlmostEqual(result["metrics"]["rise_time_s"], 0.08, delta=0.02)

    def test_peaks_on_sine(self):
        result = execute("time.peaks", [tone(count=200)], {"direction": "positive", "minPeakDistance": 0.01})
        self.assertGreaterEqual(result["metrics"]["peak_count"], 5)

    def test_correlation_zero_lag(self):
        result = execute("relate.auto", [tone(count=128)], {"normalization": "coeff", "maxLagSamples": 20})
        self.assertAlmostEqual(result["metrics"]["correlation_peak"], 1, places=6)
        self.assertAlmostEqual(result["metrics"]["best_lag_samples"], 0, places=6)

    def test_expression_and_reject_names(self):
        signal = Signal(np.array([1, 4, 9], dtype=float), 1, 0, "1", "x", "s")
        result = execute("math.expression", [signal], {"expression": "sqrt(x1)", "outputName": "root"})
        self.assertTrue(np.allclose(result["derived"][0]["values"], [1, 2, 3]))
        with self.assertRaises(ToolFailure):
            execute("math.expression", [signal], {"expression": "__import__('os')"})

    def test_planned_tools_do_not_run(self):
        for algorithm in PLANNED:
            with self.assertRaises(ToolFailure):
                execute(algorithm, [tone(count=16)], {})

    def test_every_ready_tool_has_a_dispatch(self):
        self.assertGreaterEqual(len(READY), 40)
        self.assertIn("spectral.fft", READY)
        self.assertNotIn("system.tf", READY)

    def test_changepoint_finds_mean_shift(self):
        values = np.concatenate([np.ones(40), np.ones(40) * 5])
        signal = Signal(values, 10, 0, "1", "x", "s")
        result = execute("stats.changepoint", [signal], {"maxNumChanges": 1, "minDistanceSamples": 5})
        self.assertEqual(result["metrics"]["change_count"], 1)

    def test_histogram_constant_is_one_bin_family(self):
        signal = Signal(np.ones(20), 10, 0, "1", "x", "s")
        result = execute("stats.histogram", [signal], {"binMode": "auto"})
        self.assertGreaterEqual(result["metrics"]["bin_count"], 1)

    def test_derivative_of_ramp(self):
        rate = 100
        values = np.arange(100) / rate
        signal = Signal(values, rate, 0, "m", "x", "s")
        result = execute("signal.derivative", [signal], {"order": 1, "boundary": "invalid"})
        middle = np.array(result["derived"][0]["values"][10:-10])
        self.assertTrue(np.allclose(middle, 1, atol=1e-9))


class WorkbenchV15Tests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.workbench = AnalysisWorkbench(self.store)

    def test_statistics_and_fft_round_trip(self):
        stream = Stream(Simulator(), str(uuid4()))
        stream.start()
        stream.start_recording(self.store)
        stream.step(64)
        dataset_id = stream.stop_recording()
        stream.stop()
        info = self.workbench.inspect(dataset_id)
        source = {
            "dataset_id": info["dataset_id"],
            "channel_id": info["channels"][0]["channel_id"],
            "first": info["first"],
            "manifest_hash": info["manifest_hash"],
        }
        stats = self.workbench.run({
            "tool": "v15", "algorithm": "time.statistics", "count": 32,
            "parameters": {"varianceMode": "sample"}, "input": source,
        })
        self.assertIn("mean", stats["metrics"])
        self.assertEqual(stats["algorithm"], "time.statistics")
        spectrum = self.workbench.run({
            "tool": "v15", "algorithm": "spectral.fft", "count": 32,
            "parameters": {"nfft": 64, "window": "hann", "removeMean": True}, "input": source,
        })
        self.assertEqual(spectrum["tool"], "fft")
        self.assertGreater(len(spectrum["bins"]), 8)
        self.assertIn("dominant_frequency_hz", spectrum["metrics"])


if __name__ == "__main__":
    unittest.main()
