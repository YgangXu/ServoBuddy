"""A3 signal processing: SB-M0-ANL-009..012 and derived Dataset contract."""

import math
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy import signal_processing as dsp
from servobuddy import transforms
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.dataset import DatasetStore
from servobuddy.signal_analysis import AnalysisError

PROJECT = "00000000-0000-4000-8000-000000000001"
RATE = 1000.0
PERIOD_NS = 1_000_000


def write_dataset(store, columns, *, t0_ns=0, period_ns=PERIOD_NS):
    """columns: {name: (unit, [values or (value, quality)])}"""
    channels = [{"channel_id": f"00000000-0000-4000-8000-{index:012d}", "name": name, "unit": unit}
                for index, (name, (unit, _)) in enumerate(columns.items())]
    writer = store.begin_import(
        project_id=PROJECT, channels=channels, period_ns=period_ns, t0_ns=t0_ns,
        source={"type": "import", "source_id": "00000000-0000-4000-8000-0000000000aa", "source_version": "1", "provenance": {
            "content_sha256": "0" * 64, "adapter_name": "fixture", "adapter_version": "1",
            "mapping_snapshot": {}}},
    )
    series = [values for _, values in columns.values()]
    rows = []
    for index in range(len(series[0])):
        rows.append([item[index] if isinstance(item[index], tuple) else (item[index], 0) for item in series])
    writer.append_rows(rows)
    written = writer.finish()
    ids = {channel["name"]: channel["channel_id"] for channel in channels}
    return written, ids


def selection(written, channel_id, first=0):
    return {"dataset_id": written["dataset_id"], "channel_id": channel_id, "first": first,
            "manifest_hash": written["manifest_hash"]}


class CalculusVectors(unittest.TestCase):
    """SB-M0-ANL-009 differentiation and integration."""

    def test_derivative_of_quadratic_is_exact(self):
        dt = 0.01
        values = [(index * dt) ** 2 for index in range(50)]
        result = dsp.derivative(values, dt, order=1)
        for index, value in enumerate(result):
            self.assertAlmostEqual(value, 2 * index * dt, places=9)
        second = dsp.derivative(values, dt, order=2)
        for value in second:
            self.assertAlmostEqual(value, 2.0, places=6)

    def test_trapezoid_integral_of_sine(self):
        size, dt = 1001, math.pi / 1000
        values = [math.sin(index * dt) for index in range(size)]
        cumulative = dsp.cumulative_integral(values, dt, initial=0.0)
        self.assertAlmostEqual(cumulative[-1], 2.0, places=5)
        self.assertAlmostEqual(dsp.definite_integral(values, dt), 2.0, places=5)
        self.assertEqual(cumulative[0], 0.0)

    def test_detrend_and_normalize(self):
        line = [3 + 2 * index for index in range(10)]
        self.assertTrue(all(abs(value) < 1e-12 for value in dsp.detrend(line, "linear")))
        zscore = dsp.normalize([1.0, 2.0, 3.0], "zscore")
        self.assertAlmostEqual(sum(zscore), 0)
        self.assertEqual(dsp.normalize([2.0, 4.0, 6.0], "minmax"), [0.0, 0.5, 1.0])
        with self.assertRaises(AnalysisError):
            dsp.normalize([1.0, 1.0], "zscore")


class FilterVectors(unittest.TestCase):
    """SB-M0-ANL-010 FIR/IIR/notch, causal vs zero-phase."""

    def tone(self, frequency, size=2000):
        return [math.sin(math.tau * frequency * index / RATE) for index in range(size)]

    def gain(self, design, frequency):
        return abs(dsp.design_response(design, [frequency], RATE)[0])

    def fir(self, *args):
        return {"type": "fir", "taps": dsp.fir_design(*args)}

    def iir(self, *args, **kwargs):
        return {"type": "iir", "sections": dsp.iir_design(*args, **kwargs)}

    def test_fir_lowpass_response(self):
        design = self.fir("lowpass", [50.0], RATE, 101)
        self.assertAlmostEqual(self.gain(design, 0.0), 1.0, places=9)
        self.assertLess(self.gain(design, 200.0), 0.01)

    def test_butterworth_lowpass_is_minus_3db_at_cutoff(self):
        for order in (2, 4, 6, 8):
            with self.subTest(order=order):
                design = self.iir("lowpass", [100.0], RATE, order)
                self.assertAlmostEqual(self.gain(design, 0.0), 1.0, places=9)
                self.assertAlmostEqual(self.gain(design, 100.0), 1 / math.sqrt(2), places=6)
                self.assertLess(self.gain(design, 400.0), self.gain(design, 200.0))

    def test_notch_removes_target_tone(self):
        design = self.iir("notch", [50.0], RATE, 2, q=10)
        self.assertLess(self.gain(design, 50.0), 1e-9)
        self.assertGreater(self.gain(design, 10.0), 0.99)
        values = [a + b for a, b in zip(self.tone(50.0), self.tone(5.0))]
        output, _ = dsp.apply_filter(design, values, direction="causal", initial="zero")
        tail = output[1000:]
        reference = self.tone(5.0)[1000:]
        self.assertLess(max(abs(a - b) for a, b in zip(tail, reference)), 0.05)

    def test_zero_phase_has_no_lag_and_causal_lags(self):
        design = self.iir("lowpass", [50.0], RATE, 4)
        values = self.tone(5.0)
        causal, _ = dsp.apply_filter(design, values, direction="causal", initial="zero")
        zero_phase, info = dsp.apply_filter(design, values, direction="zero_phase", initial="zero")
        middle = slice(500, 1500)
        self.assertLess(max(abs(a - b) for a, b in zip(zero_phase[middle], values[middle])), 0.01)
        self.assertGreater(max(abs(a - b) for a, b in zip(causal[middle], values[middle])), 0.05)
        self.assertIn("padding", info)

    def test_invalid_filter_parameters_rejected(self):
        with self.assertRaises(AnalysisError):
            dsp.fir_design("lowpass", [600.0], RATE, 31)
        with self.assertRaises(AnalysisError):
            dsp.fir_design("lowpass", [50.0], RATE, 32)
        with self.assertRaises(AnalysisError):
            dsp.iir_design("lowpass", [50.0], RATE, 3)


class ResampleAndCorrelation(unittest.TestCase):
    """SB-M0-ANL-012 resampling and SB-M0-ANL-011 correlation lag sign."""

    def test_decimate_keeps_passband_and_upsample_interpolates(self):
        values = [math.sin(math.tau * 5 * index / RATE) for index in range(1000)]
        result, details = dsp.decimate(values, 4, RATE)
        self.assertEqual(len(result), 250)
        self.assertLess(max(abs(result[k] - values[4 * k]) for k in range(20, 230)), 0.01)
        self.assertEqual(details["anti_alias"]["family"], "fir_windowed_sinc")
        self.assertEqual(dsp.upsample_linear([0.0, 2.0], 2), [0.0, 1.0, 2.0])

    def test_cross_correlation_positive_lag_means_y_lags_x(self):
        base = [math.sin(index * 0.37) + 0.3 * math.sin(index * 1.3) for index in range(400)]
        delayed = [0.0] * 7 + base[:-7]
        result, series = dsp.cross_correlation(base, delayed, 20, "coefficient")
        self.assertEqual(result["best_lag_samples"], 7)
        self.assertGreater(result["best_value"], 0.95)
        self.assertEqual(len(series), 41)
        auto, _ = dsp.cross_correlation(base, base, 5, "coefficient")
        self.assertEqual(auto["best_lag_samples"], 0)
        self.assertAlmostEqual(auto["zero_lag_value"], 1.0, places=12)


class StepMetrics(unittest.TestCase):
    """SB-M0-ANL-011 transient characteristics on an analytic first-order step."""

    def test_first_order_step(self):
        dt, tau = 1e-4, 0.01
        values = [0.0] * 10 + [1 - math.exp(-index * dt / tau) for index in range(2000)]
        result = dsp.step_metrics(values, dt, reference_samples=8)
        self.assertAlmostEqual(result["rise_time_s"], tau * math.log(9), delta=2 * dt)
        self.assertAlmostEqual(result["settling_time_s"] - 10 * dt, tau * math.log(50), delta=2 * dt)
        self.assertLess(result["overshoot_pct"], 0.5)


class TransformRules(unittest.TestCase):
    """SB-M0-ANL-011 signal math: units, invalid domain, quality propagation."""

    def source(self, unit="A"):
        return {"unit": unit, "time_base": {"period_ns": PERIOD_NS}, "time_start_ns": 0, "rate_hz": RATE,
                "channel_name": "x"}

    def test_units_and_domain(self):
        samples = [(-4.0, 0), (4.0, 0), (0.0, 1)]
        squared = transforms.apply("square", {}, self.source(), samples)
        self.assertEqual(squared["unit"], "A²")
        self.assertEqual([value for value, _ in squared["values"]], [16.0, 16.0, 0.0])
        self.assertEqual(squared["values"][2][1], 1)
        root = transforms.apply("sqrt", {}, self.source(), samples)
        self.assertEqual(root["values"][0][1], 3)
        self.assertTrue(root["warnings"])
        ratio = transforms.apply("divide", {}, self.source(), [(1.0, 0), (1.0, 0)],
                                 other=self.source("V"), other_samples=[(0.0, 0), (2.0, 0)])
        self.assertEqual(ratio["unit"], "A/V")
        self.assertEqual(ratio["values"][0], (0.0, 3))
        self.assertEqual(ratio["values"][1], (0.5, 0))
        with self.assertRaises(AnalysisError) as raised:
            transforms.apply("add", {}, self.source(), [(1.0, 0)], other=self.source("V"),
                             other_samples=[(1.0, 0)])
        self.assertEqual(raised.exception.code, "ANALYSIS_UNIT_MISMATCH")

    def test_contiguous_ops_reject_gaps_and_record_axis(self):
        with self.assertRaises(AnalysisError):
            transforms.apply("derivative", {}, self.source(), [(1.0, 0), (2.0, 1), (3.0, 0)])
        derived = transforms.apply("derivative", {}, self.source(), [(0.0, 0), (1.0, 0), (2.0, 0)])
        self.assertEqual(derived["unit"], "A/s")
        self.assertAlmostEqual(derived["values"][1][0], 1000.0, places=3)
        shifted = transforms.apply("time_shift", {"shift_ns": 3 * PERIOD_NS}, self.source(), [(1.0, 0)])
        self.assertEqual(shifted["t0_ns"], 3 * PERIOD_NS)


class DerivedDataset(unittest.TestCase):
    """Derived signals are complete Datasets with a schema-valid derivation record."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = DatasetStore(Path(self.temp.name) / "workspace")
        self.workbench = AnalysisWorkbench(self.store)
        values = [math.sin(math.tau * 10 * index / RATE) + 0.5 * math.sin(math.tau * 200 * index / RATE)
                  for index in range(1024)]
        self.written, self.ids = write_dataset(self.store, {"current": ("A", values),
                                                            "voltage": ("V", [2.0] * 1024)})

    def tearDown(self):
        self.temp.cleanup()

    def test_filter_creates_derived_dataset_and_source_is_untouched(self):
        before = self.store.open_replay(self.written["dataset_id"]).manifest
        summary = self.workbench.run({
            "tool": "transform", "operation": "filter", "count": 1024,
            "input": selection(self.written, self.ids["current"]),
            "parameters": {"family": "iir", "kind": "lowpass", "cutoff_hz": 50.0, "order": 4,
                           "direction": "zero_phase"},
        })
        derived = summary["metrics"]["derived"]
        manifest = self.store.open_replay(derived["dataset_id"]).manifest
        self.assertEqual(manifest["source"]["type"], "derived")
        record = manifest["source"]["derivation"]
        self.assertEqual(record["operation"], "filter")
        self.assertEqual(record["source_refs"][0]["dataset_id"], self.written["dataset_id"])
        self.assertEqual(record["source_refs"][0]["manifest_hash"], self.written["manifest_hash"])
        self.assertEqual(manifest["channels"][0]["unit"], "A")
        self.assertEqual(self.store.open_replay(self.written["dataset_id"]).manifest, before)
        self.assertTrue(any("non-causal" in warning for warning in summary["warnings"]))

        spectrum = self.workbench.run({
            "tool": "fft", "count": 1024, "nfft": 1024, "window": "hann", "remove_dc": True,
            "input": {"dataset_id": derived["dataset_id"], "channel_id": derived["channel_id"],
                      "first": 0, "manifest_hash": derived["manifest_hash"]},
        })
        self.assertAlmostEqual(spectrum["metrics"]["dominant_frequency_hz"], 10, delta=1)

    def test_binary_transform_and_unit_rule(self):
        summary = self.workbench.run({
            "tool": "transform", "operation": "multiply", "count": 64,
            "input": selection(self.written, self.ids["current"]),
            "comparison": selection(self.written, self.ids["voltage"]),
            "output_name": "power",
        })
        derived = summary["metrics"]["derived"]
        self.assertEqual(derived["unit"], "A·V")
        self.assertEqual(derived["channel_name"], "power")
        record = self.store.open_replay(derived["dataset_id"]).manifest["source"]["derivation"]
        self.assertEqual(len(record["source_refs"]), 2)

    def test_resource_limit_on_upsample(self):
        with self.assertRaises(AnalysisError):
            self.workbench.run({
                "tool": "transform", "operation": "upsample", "count": 1024,
                "input": selection(self.written, self.ids["current"]), "parameters": {"factor": 200},
            })


if __name__ == "__main__":
    unittest.main()
