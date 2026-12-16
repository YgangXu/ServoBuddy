"""A2 Gate 2: spectral fixed vectors (SB-M0-ANL-003/005/006/007)."""

import cmath
import math
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.signal_analysis import AnalysisError, WINDOWS  # noqa: E402
from servobuddy.spectral_analysis import (  # noqa: E402
    detrend, spectrum, window_calibration, window_weights,
)


def valid(values):
    return [(value, 0) for value in values]


def tones(size, components, offset=0.0):
    return [offset + sum(amplitude * math.cos(math.tau * cycles * i / size + phase)
                         for amplitude, cycles, phase in components)
            for i in range(size)]


class WindowCalibration(unittest.TestCase):
    """SB-M0-ANL-005: coherent gain, energy normalisation and ENBW."""

    # Periodic windows, N -> large; reference values from the cosine-sum definitions
    # (Harris 1978) and SciPy 1.x `signal.get_window(..., fftbins=True)`.
    REFERENCE = {
        "rectangular": (1.0, 1.0),
        "hann": (0.5, 1.5),
        "hamming": (0.54, 1.3628),
        "blackman": (0.42, 1.7268),
        "flattop": (0.21557895, 3.7702),
    }

    def test_coherent_gain_and_enbw_match_reference(self):
        for window, (gain, enbw) in self.REFERENCE.items():
            with self.subTest(window=window):
                result = window_calibration(window, 4096, 1000.0)
                self.assertAlmostEqual(result["coherent_gain"], gain, places=8)
                self.assertAlmostEqual(result["enbw_bins"], enbw, delta=1e-4)
                self.assertAlmostEqual(result["enbw_hz"], enbw * 1000.0 / 4096, delta=1e-4)

    def test_windows_are_periodic_and_peak_at_centre(self):
        for window in WINDOWS:
            with self.subTest(window=window):
                weights = window_weights(window, 64)
                self.assertAlmostEqual(max(weights), weights[32], places=12)
                for k in range(1, 32):
                    self.assertAlmostEqual(weights[32 - k], weights[32 + k], places=12)

    def test_on_bin_amplitude_is_exact_for_every_window(self):
        size = 256
        samples = valid(tones(size, [(3, 10, -math.pi / 2), (.75, 20, 0)]))
        for window in WINDOWS:
            with self.subTest(window=window):
                result, bins = spectrum(samples, 1024, nfft=size, window=window, remove_dc=True)
                self.assertAlmostEqual(bins[10][1], 3, places=10)
                self.assertAlmostEqual(bins[20][1], .75, places=10)
                self.assertEqual(result["dominant_frequency_hz"], 40)
                self.assertAlmostEqual(result["total_psd_power"], (9 + .75 ** 2) / 2, places=9)


class SpectrumVectors(unittest.TestCase):
    """SB-M0-ANL-003: FFT frequency, amplitude and phase."""

    def test_phase_of_cosine_and_sine(self):
        size = 64
        _, bins = spectrum(valid(tones(size, [(2, 5, 0)])), 64, nfft=size,
                           window="rectangular", remove_dc=False)
        self.assertAlmostEqual(bins[5][4], 0, places=12)
        _, bins = spectrum(valid(tones(size, [(2, 5, -math.pi / 2)])), 64, nfft=size,
                           window="rectangular", remove_dc=False)
        self.assertAlmostEqual(bins[5][4], -math.pi / 2, places=12)
        self.assertIsNone(bins[7][4])

    def test_asd_is_sqrt_psd_and_columns_are_stable(self):
        _, bins = spectrum(valid(tones(128, [(1, 9, .3)])), 500, nfft=128, window="hann",
                           remove_dc=True)
        for frequency, amplitude, psd, asd, _ in bins:
            self.assertAlmostEqual(asd, math.sqrt(psd), places=15)
        self.assertEqual(len(bins), 65)
        self.assertEqual(bins[-1][0], 250)

    def test_nonbin_tone_matches_direct_dft(self):
        rng = random.Random(7)
        size = 64
        values = [1.1 * math.sin(math.tau * 7.35 * i / size) + rng.gauss(0, .02) for i in range(size)]
        result, bins = spectrum(valid(values), 256, nfft=128, window="blackman", remove_dc=False,
                                zero_pad=True)
        weights = window_weights("blackman", size)
        for k in (0, 7, 15, 64):
            direct = sum(v * w * cmath.exp(-1j * math.tau * i * k / 128)
                         for i, (v, w) in enumerate(zip(values, weights)))
            sides = 1 if k in (0, 64) else 2
            self.assertAlmostEqual(bins[k][1], sides * abs(direct) / sum(weights), places=12)
        self.assertLessEqual(abs(result["dominant_frequency_hz"] - 7.35 * 4), 256 / 128)
        self.assertTrue(result["zero_padded"])
        self.assertEqual(result["true_resolution_hz"], 4)

    def test_rejects_implicit_zero_padding_and_bad_parameters(self):
        samples = valid(tones(32, [(1, 3, 0)]))
        with self.assertRaisesRegex(AnalysisError, "zero_pad"):
            spectrum(samples, 100, nfft=64, window="hann", remove_dc=True)
        with self.assertRaisesRegex(AnalysisError, "power-of-two"):
            spectrum(samples, 100, nfft=48, window="hann", remove_dc=True)
        with self.assertRaisesRegex(AnalysisError, "Window"):
            spectrum(samples, 100, nfft=32, window="kaiser", remove_dc=True)
        with self.assertRaisesRegex(AnalysisError, "contiguous"):
            spectrum(samples[:-1] + [(0.0, 1)], 100, nfft=32, window="hann", remove_dc=True)
        with self.assertRaises(AnalysisError) as raised:
            spectrum(samples[:8], 100, nfft=16, window="hann", remove_dc=True)
        self.assertEqual(raised.exception.code, "ANALYSIS_INSUFFICIENT_SAMPLES")
        with self.assertRaisesRegex(AnalysisError, "conflicts"):
            spectrum(samples, 100, nfft=32, window="hann", remove_dc=False, detrend_mode="linear")

    def test_linear_detrend_removes_ramp(self):
        ramp = [2.0 + .5 * i for i in range(64)]
        self.assertTrue(all(abs(value) < 1e-12 for value in detrend(ramp, "linear")))
        _, bins = spectrum(valid(ramp), 64, nfft=64, window="hann", detrend_mode="linear")
        self.assertLess(max(item[1] for item in bins), 1e-12)


class PsdVectors(unittest.TestCase):
    """SB-M0-ANL-006: periodogram / Welch PSD and ASD scaling."""

    def test_rectangular_periodogram_satisfies_parseval(self):
        rng = random.Random(1)
        values = [rng.gauss(0, 1) for _ in range(1024)]
        result, _ = spectrum(valid(values), 2000, nfft=1024, window="rectangular", remove_dc=False)
        mean_square = math.fsum(v * v for v in values) / len(values)
        self.assertAlmostEqual(result["total_psd_power"], mean_square, places=10)

    def test_welch_white_noise_level_and_band_integral(self):
        rng = random.Random(2)
        sigma, rate = 0.5, 1000.0
        values = [rng.gauss(0, sigma) for _ in range(8192)]
        result, bins = spectrum(valid(values), rate, nfft=256, window="hann", remove_dc=True,
                                method="welch", segment_length=256, overlap=.5,
                                bands=[[0, rate / 2], [100, 200]])
        self.assertEqual(result["segment_count"], 63)
        self.assertEqual(result["unused_tail_samples"], 0)
        self.assertEqual(result["averaging"], "linear power")
        expected_level = 2 * sigma ** 2 / rate
        interior = [psd for _, _, psd, _, _ in bins[1:-1]]
        self.assertAlmostEqual(math.fsum(interior) / len(interior), expected_level,
                               delta=expected_level * .05)
        self.assertAlmostEqual(result["bands"][0]["power"], sigma ** 2, delta=sigma ** 2 * .05)
        self.assertAlmostEqual(result["bands"][1]["power"], sigma ** 2 / 5, delta=sigma ** 2 * .05 / 2)
        self.assertAlmostEqual(result["bands"][0]["rms"], math.sqrt(result["bands"][0]["power"]))
        self.assertTrue(all(item[4] is None for item in bins))

    def test_welch_reports_unused_tail(self):
        values = tones(300, [(1, 10, 0)])
        result, _ = spectrum(valid(values), 300, nfft=128, window="hann", remove_dc=True,
                             method="welch", segment_length=128, overlap=0)
        self.assertEqual((result["segment_count"], result["unused_tail_samples"]), (2, 44))

    def test_band_power_of_windowed_tone_captures_main_lobe(self):
        size = 512
        result, _ = spectrum(valid(tones(size, [(2, 40, 0)])), 512, nfft=size, window="hann",
                             remove_dc=True, bands=[[30, 50]])
        self.assertAlmostEqual(result["bands"][0]["power"], 2.0, places=10)

    def test_rejects_invalid_bands(self):
        samples = valid(tones(64, [(1, 4, 0)]))
        for bands in ([[10, 5]], [[0, 1000]], "x", [[1, 2]] * 17):
            with self.subTest(bands=bands), self.assertRaises(AnalysisError):
                spectrum(samples, 64, nfft=64, window="hann", remove_dc=True, bands=bands)


class PeakVectors(unittest.TestCase):
    """SB-M0-ANL-007: peaks, harmonics and THD."""

    def test_thd_of_two_harmonics(self):
        size = 1024
        values = tones(size, [(1.0, 16, 0), (.1, 32, 0), (.05, 48, 0)])
        result, _ = spectrum(valid(values), 1024, nfft=size, window="hann", remove_dc=True)
        self.assertEqual(result["dominant_frequency_hz"], 16)
        self.assertEqual([item["order"] for item in result["harmonics"]], [2, 3])
        self.assertAlmostEqual(result["thd_ratio"], math.sqrt(.1 ** 2 + .05 ** 2), places=9)
        self.assertEqual(result["thd_orders"], 10)

    def test_peak_prominence_and_width(self):
        size = 256
        values = tones(size, [(4.0, 20, 0), (1.0, 60, 0)])
        result, _ = spectrum(valid(values), 256, nfft=size, window="hann", remove_dc=True,
                             peak_count=2)
        first, second = result["peaks"]
        self.assertEqual((first["frequency_hz"], second["frequency_hz"]), (20, 60))
        self.assertAlmostEqual(first["amplitude"], 4.0, places=10)
        self.assertAlmostEqual(first["prominence"], 4.0, places=10)
        # Hann main lobe: neighbours are half height, so full width at half prominence is 2 bins.
        self.assertAlmostEqual(first["width_hz"], 2.0, places=10)
        self.assertEqual(result["peak_parameters"], {"count": 2, "min_relative_height": .01})

    def test_flat_signal_has_no_peaks(self):
        result, _ = spectrum(valid([1.0] * 64), 64, nfft=64, window="hann", remove_dc=True)
        self.assertEqual(result["peaks"], [])
        self.assertIsNone(result["dominant_frequency_hz"])
        self.assertIsNone(result["thd_ratio"])

    def test_results_are_deterministic(self):
        rng = random.Random(3)
        samples = valid([rng.gauss(0, 1) for _ in range(512)])
        options = dict(nfft=128, window="flattop", remove_dc=True, method="welch",
                       segment_length=128, overlap=.25)
        self.assertEqual(spectrum(samples, 100, **options), spectrum(samples, 100, **options))


if __name__ == "__main__":
    unittest.main()
