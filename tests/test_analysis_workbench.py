import cmath
import math
import random
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

import dataset_prototype
from servobuddy.analysis_workbench import AnalysisWorkbench
from servobuddy.response_analysis import margins, response
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore
from servobuddy.signal_analysis import AnalysisError, WINDOWS, correlation, spectrum, statistics


class AnalysisVectors(unittest.TestCase):
    def test_shared_quality_policy_spectrum_and_correlation(self):
        values = [(math.sin(2*math.pi*i/8), 2 if i == 2 else 0) for i in range(64)]
        with self.assertRaises(AnalysisError):
            spectrum(values, 64, nfft=64, window="hann", remove_dc=True)
        policy = {"include_codes": [0, 2], "exclude_codes": [1, 3, 4]}
        stats, _ = spectrum(values, 64, nfft=64, window="hann", remove_dc=True, quality_policy=policy)
        self.assertEqual(stats["dominant_frequency_hz"], 8)
        self.assertEqual(correlation(values, values)["valid_pairs"], 63)
        self.assertEqual(correlation(values, values, policy)["valid_pairs"], 64)

    def test_h1_known_gain_delay_and_missing_excitation(self):
        rng = random.Random(391)
        x = [rng.uniform(-1, 1) for _ in range(4096)]
        stats, bins = response(x, [0] + [2*v for v in x[:-1]], 1024,
                               segment_length=256, window="hann")
        row = next(row for row in bins if row[0] == 128)
        self.assertAlmostEqual(row[1], 20*math.log10(2), delta=0.1)
        self.assertAlmostEqual(row[2], -45, delta=1)
        self.assertAlmostEqual(row[3], math.sqrt(2), delta=0.05)
        self.assertAlmostEqual(row[4], -math.sqrt(2), delta=0.05)
        self.assertGreater(row[5], 0.99)
        self.assertNotIn("gain_margin_db", stats)
        for signal, size in (([0]*4096, 256), (x, 251), (x, 8192)):
            with self.assertRaises(AnalysisError):
                response(signal, x, 1024, segment_length=size, window="hann")

    def test_margins_do_not_bridge_unexcited_frequencies(self):
        rows = [[1, 2, -120], [2, -2, -160], [3, -6, -200]]
        self.assertEqual(margins(rows, 1), {"gain_crossover_hz": 1.5,
                                           "phase_margin_deg": 40, "gain_margin_db": 4})
        self.assertTrue(all(v is None for v in margins(rows[::2], 1).values()))


    def test_sb_m0_anl_002_known_statistics_and_quality(self):
        result = statistics(
            [(1, 0), (-1, 0), (3, 0), (-3, 0), (999, 2), (float("nan"), 0)],
            variance_mode="population",
        )
        self.assertEqual(result["mean"], 0)
        self.assertEqual(result["median"], 0)
        self.assertEqual(result["variance"], 5)
        self.assertEqual(result["standard_deviation"], math.sqrt(5))
        self.assertEqual(result["rms"], math.sqrt(5))
        self.assertEqual(result["peak"], 3)
        self.assertEqual(result["peak_to_peak"], 6)
        self.assertEqual((result["minimum"], result["maximum"]), (-3, 3))
        self.assertEqual((result["valid_samples"], result["excluded_samples"]), (4, 2))
        with self.assertRaisesRegex(AnalysisError, "no valid samples"):
            statistics([(1, 1)], variance_mode="population")

    def test_sb_m0_anl_003_window_gain_psd_and_harmonics(self):
        size = 256
        values = [3 * math.sin(math.tau * 10 * i / size) + .75 * math.cos(math.tau * 20 * i / size)
                  for i in range(size)]
        samples = [(value, 0) for value in values]
        for window in WINDOWS:
            with self.subTest(window=window):
                result, bins = spectrum(samples, 1024, nfft=size, window=window, remove_dc=True)
                self.assertEqual(result["dominant_frequency_hz"], 40)
                self.assertAlmostEqual(bins[10][1], 3, places=10)
                self.assertAlmostEqual(bins[20][1], .75, places=10)
                self.assertEqual(result["harmonics"][0]["frequency_hz"], 80)
                self.assertAlmostEqual(result["total_psd_power"], (3**2 + .75**2) / 2, places=10)

    def test_sb_m0_anl_003_nonbin_signal_with_noise_against_direct_dft(self):
        rng = random.Random(42)
        size = 64
        values = [1.1 * math.sin(math.tau * 7.35 * i / size) + rng.gauss(0, .02) for i in range(size)]
        options = dict(nfft=128, window="hann", remove_dc=False, zero_pad=True)
        result, bins = spectrum([(value, 0) for value in values], 256, **options)
        weights = [.5 - .5 * math.cos(math.tau * i / size) for i in range(size)]
        for k in (0, 3, 15, 64):
            direct = abs(sum(value * weight * cmath.exp(-1j * math.tau * i * k / 128)
                             for i, (value, weight) in enumerate(zip(values, weights))))
            sides = 1 if k in (0, 64) else 2
            self.assertAlmostEqual(bins[k][1], sides * direct / sum(weights), places=12)
            self.assertAlmostEqual(bins[k][2], sides * direct**2 / (256 * sum(w*w for w in weights)),
                                   places=12)
        self.assertLessEqual(abs(result["dominant_frequency_hz"] - 7.35 * 4), 1)
        self.assertGreater(result["noise_floor_psd"], 0)
        self.assertEqual((result, bins), spectrum([(value, 0) for value in values], 256, **options))

    def test_sb_m0_anl_003_dc_nyquist_and_reject_invalid_fft(self):
        dc = [(4.0 + (-1)**i, 0) for i in range(32)]
        _, bins = spectrum(dc, 128, nfft=32, window="rectangular", remove_dc=False)
        self.assertAlmostEqual(bins[0][1], 4)
        self.assertAlmostEqual(bins[-1][1], 1)
        _, bins = spectrum(dc, 128, nfft=32, window="rectangular", remove_dc=True)
        self.assertAlmostEqual(bins[0][1], 0)
        with self.assertRaisesRegex(AnalysisError, "contiguous"):
            spectrum(dc[:-1] + [(0, 1)], 128, nfft=32, window="hann", remove_dc=True)
        with self.assertRaisesRegex(AnalysisError, "power-of-two"):
            spectrum(dc, 128, nfft=33, window="hann", remove_dc=True)

    def test_correlations_are_pairwise_and_constant_is_undefined(self):
        left = [(1, 0), (2, 0), (3, 0), (4, 1)]
        right = [(-2, 0), (-4, 0), (-6, 0), (999, 0)]
        self.assertEqual(correlation(left, right), {"pearson_r": -1, "valid_pairs": 3, "excluded_pairs": 1})
        self.assertIsNone(correlation(left, [(1, 0)] * 4)["pearson_r"])


class AnalysisIntegrationTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(root)
        self.workbench = AnalysisWorkbench(self.store)

    def record(self, offset=0):
        stream = Stream(Simulator(), str(uuid4()))
        stream.start()
        if offset:
            stream.step(offset)
        stream.start_recording(self.store)
        stream.step(32)
        dataset_id = stream.stop_recording()
        stream.stop()
        return self.workbench.inspect(dataset_id)

    def source(self, info, channel=0, first=None):
        return {"dataset_id": info["dataset_id"], "channel_id": info["channels"][channel]["channel_id"],
                "first": info["first"] if first is None else first, "manifest_hash": info["manifest_hash"]}

    def test_sb_m0_anl_001_and_004_cross_dataset_comparison_snapshot_and_reopen(self):
        left, right = self.record(), self.record(8)
        original = (self.store.workspace / left["dataset_id"] / "manifest.json").read_bytes()
        argument = {"tool": "compare", "count": 24, "input": self.source(left),
                    "comparison": self.source(right, 0)}
        result = self.workbench.run(argument)
        self.assertAlmostEqual(result["metrics"]["pearson_r"], 1)
        self.assertEqual([item["first"] for item in result["sources"]], [0, 8])
        self.assertEqual(result["sources"][1]["manifest_hash"], right["manifest_hash"])
        self.assertEqual(result["sources"][0]["time_end_ns"], 23_000_000)
        two = self.workbench.run({**argument, "comparison": self.source(left, 1)})
        self.assertAlmostEqual(two["metrics"]["pearson_r"], -1)
        repeated = self.workbench.run(argument)
        self.assertEqual(result["metrics"], repeated["metrics"])
        self.assertNotEqual(result["analysis_result_id"], repeated["analysis_result_id"])
        verified = AnalysisWorkbench(self.store).get_result(result["analysis_result_id"])
        self.assertEqual(result, verified)
        self.assertEqual((self.store.workspace / left["dataset_id"] / "manifest.json").read_bytes(), original)

    def test_window_budget_and_series_pagination(self):
        info = self.record()
        source = self.source(info)
        with self.assertRaisesRegex(ValueError, "32768"):
            self.workbench.run({"tool": "statistics", "count": 10000000,
                                "variance_mode": "population", "input": source})
        with self.assertRaisesRegex(ValueError, "exceeds"):
            self.workbench.run({"tool": "statistics", "count": 33,
                                "variance_mode": "population", "input": source})
        with self.assertRaisesRegex(AnalysisError, "Hash changed"):
            self.workbench.run({"tool": "statistics", "count": 16, "variance_mode": "population",
                                "input": {**source, "manifest_hash": "0" * 64}})
        result = self.workbench.run({"tool": "fft", "count": 32, "input": source,
                                     "nfft": 1024, "window": "hann", "remove_dc": True,
                                     "zero_pad": True})
        self.assertTrue(result["metrics"]["zero_padded"])
        self.assertEqual(result["metrics"]["true_resolution_hz"], 1000 / 32)
        page = self.workbench.get_series(result["analysis_result_id"], 512, 512)
        self.assertEqual(page["total"], 513)
        self.assertEqual(page["bins"][0][0], 500)

    def test_inspection_rejects_corrupt_original(self):
        info = self.record()
        chunk = self.store.workspace / info["dataset_id"] / "chunks" / "00000000.bin"
        chunk.write_bytes(chunk.read_bytes()[:-1])
        with self.assertRaisesRegex(ValueError, "cannot be replayed"):
            self.workbench.inspect(info["dataset_id"])
        self.assertEqual(self.store.status(info["dataset_id"]), "corrupt")

    def test_large_dataset_has_bounded_analysis_and_raw_windows(self):
        stream = Stream(Simulator(), str(uuid4()))
        stream.start()
        writer = self.store.begin(stream)
        for _ in range(34):
            writer.append(stream.source.read_batch(stream.id, stream.period_ns, 1024))
        stream.stop()
        writer.finish(34 * 1024)
        info = self.workbench.inspect(writer.dataset_id)
        self.assertGreater(info["integrity"]["total_sample_count"], 32768)
        replay = self.store.open_replay(writer.dataset_id)
        self.assertEqual([row[0] for row in replay.samples(32767, 3)], [32767, 32768, 32769])
        result = self.workbench.run({"tool": "statistics", "count": 32, "variance_mode": "population",
                                     "input": self.source(info, first=32760)})
        self.assertEqual(result["metrics"]["valid_samples"], 32)
        self.assertEqual(result["signal_refs"][0]["from_sample_index"], 32760)
        self.assertEqual(result["previews"][0]["frame"]["last_sample_index"], 32791)
        with self.assertRaisesRegex(ValueError, "32768"):
            self.workbench.run({"tool": "statistics", "count": 34816, "variance_mode": "population",
                                "input": self.source(info)})
