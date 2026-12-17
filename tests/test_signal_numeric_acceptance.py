"""Acceptance numbers for the V1.5 algorithm corrections."""

from __future__ import annotations

import math
import unittest

import numpy as np
from scipy import signal as scipy_signal

from servobuddy.signal_tools import execute
from servobuddy.signal_tools.core import Signal, ToolFailure
from servobuddy.signal_tools.filters import design_iir


def sig(values, rate=1000.0, unit="U", name="x", t0=0.0):
    return Signal(np.asarray(values, dtype=float), rate, t0, unit, name, name)


def tone(frequency, rate=1000, count=1000, amplitude=1.0, phase=0.0, unit="U", name="x"):
    time = np.arange(count) / rate
    return sig(amplitude * np.sin(2 * math.pi * frequency * time + phase), rate, unit, name)


def nearest(result, frequency):
    bins = result["bins"]
    return min(bins, key=lambda row: abs(row[0] - frequency))


def sine_amplitude(values, rate, frequency, skip=0):
    samples = np.asarray(values[skip:], dtype=float)
    time = np.arange(len(samples)) / rate
    sine = np.sin(2 * math.pi * frequency * time)
    cosine = np.cos(2 * math.pi * frequency * time)
    return 2 * math.hypot(float(np.mean(samples * sine)), float(np.mean(samples * cosine)))


def butter_gain(frequency, cutoff, order, rate):
    ratio = math.tan(math.pi * frequency / rate) / math.tan(math.pi * cutoff / rate)
    return 1 / math.sqrt(1 + ratio ** (2 * order))


class FilterAcceptance(unittest.TestCase):
    def test_butterworth_lowpass_matches_bilinear_formula(self):
        result = execute("signal.filter", [tone(10, count=2000)], {
            "response": "lowpass", "designFamily": "butterworth", "order": 4,
            "cutoffHz": 50, "application": "causal",
        })
        sos = np.asarray(result["metrics"]["coefficients"])
        for frequency, expected in ((0, 1), (10, butter_gain(10, 50, 4, 1000)), (50, math.sqrt(0.5)), (100, butter_gain(100, 50, 4, 1000))):
            _w, response = scipy_signal.sosfreqz(sos, worN=[frequency], fs=1000)
            self.assertAlmostEqual(abs(response[0]), expected, places=4, msg=frequency)
        steady = sine_amplitude(result["derived"][0]["values"], 1000, 10, skip=500)
        self.assertAlmostEqual(steady, 1, delta=0.03)
        self.assertLess(result["metrics"]["max_pole_radius"], 1)
        self.assertEqual(result["resolved"]["realized_order"], 4)

    def test_orders_one_through_twelve_stay_inside_the_unit_circle(self):
        for order in range(1, 13):
            sos = design_iir("lowpass", "butterworth", order, 50, 1000)
            _z, poles, _k = scipy_signal.sos2zpk(sos)
            poles = poles[np.abs(poles) > 1e-8]
            self.assertLess(float(np.max(np.abs(poles))), 1)
            self.assertEqual(len(poles), order)

    def test_four_responses_of_butterworth(self):
        cases = {
            "lowpass": {"cutoffHz": 50, "keep": 10, "drop": 200},
            "highpass": {"cutoffHz": 50, "keep": 200, "drop": 10},
            "bandpass": {"cutoffLowHz": 40, "cutoffHighHz": 60, "keep": 50, "drop": 10},
            "bandstop": {"cutoffLowHz": 40, "cutoffHighHz": 60, "keep": 10, "drop": 50},
        }
        for response, item in cases.items():
            params = {"response": response, "designFamily": "butterworth", "order": 4, "application": "causal", **{
                key: value for key, value in item.items() if key.startswith("cutoff")
            }}
            kept = execute("signal.filter", [tone(item["keep"], count=2000)], params)
            dropped = execute("signal.filter", [tone(item["drop"], count=2000)], params)
            self.assertGreater(
                sine_amplitude(kept["derived"][0]["values"], 1000, item["keep"], 500),
                sine_amplitude(dropped["derived"][0]["values"], 1000, item["drop"], 500) * 10,
                response,
            )
            self.assertEqual(kept["resolved"]["realized_order"], 8 if response.startswith("band") else 4)

    def test_chebyshev_and_elliptic_have_their_defining_features(self):
        cheby1 = design_iir("lowpass", "chebyshev1", 4, 50, 1000, ripple_db=1)
        cheby2 = design_iir("lowpass", "chebyshev2", 4, 80, 1000, stop_db=40)
        elliptic = design_iir("lowpass", "elliptic", 4, 50, 1000, ripple_db=1, stop_db=40)
        for sos, frequency, ceiling in (
            (cheby1, 50, 10 ** (-1 / 20) + 0.02),
            (cheby2, 80, 10 ** (-40 / 20) * 1.5),
            (elliptic, 120, 10 ** (-40 / 20) * 2),
        ):
            _w, response = scipy_signal.sosfreqz(sos, worN=[frequency], fs=1000)
            self.assertLess(abs(response[0]), ceiling)
        zeros, _poles, _gain = scipy_signal.sos2zpk(cheby2)
        self.assertTrue(np.any(np.abs(np.abs(zeros) - 1) < 1e-6))
        zeros, _poles, _gain = scipy_signal.sos2zpk(elliptic)
        self.assertGreater(len(zeros), 0)
        _w, passband = scipy_signal.sosfreqz(cheby1, worN=[5], fs=1000)
        self.assertGreater(abs(passband[0]), 10 ** (-1 / 20) - 0.01)

    def test_fir_causal_delay_differs_from_zero_phase(self):
        params = {
            "response": "lowpass", "designFamily": "window", "order": 40,
            "cutoffHz": 40, "window": "hamming", "application": "causal",
        }
        causal = execute("signal.filter", [tone(10, count=2000)], params)
        zero = execute("signal.filter", [tone(10, count=2000)], {**params, "application": "zeroPhase"})
        self.assertFalse(np.allclose(causal["derived"][0]["values"], zero["derived"][0]["values"]))
        kernel = np.asarray(causal["metrics"]["coefficients"])
        self.assertEqual(len(kernel), 41)
        _w, delay = scipy_signal.group_delay((kernel, [1.0]), w=[10], fs=1000)
        self.assertAlmostEqual(float(delay[0]) / 1000, 0.020, places=3)
        impulse = sig(np.r_[1, np.zeros(1999)])
        causal_impulse = execute("signal.filter", [impulse], params)["derived"][0]["values"]
        zero_impulse = execute("signal.filter", [impulse], {**params, "application": "zeroPhase"})["derived"][0]["values"]
        self.assertGreater(int(np.argmax(np.abs(causal_impulse[:80]))), 5)
        self.assertLess(int(np.argmax(np.abs(zero_impulse[:80]))), 5)
        transition = execute("signal.filter", [tone(40, count=2000, amplitude=1)], params)
        transition_zero = execute("signal.filter", [tone(40, count=2000, amplitude=1)], {**params, "application": "zeroPhase"})
        once = sine_amplitude(transition["derived"][0]["values"], 1000, 40, 800)
        twice = sine_amplitude(transition_zero["derived"][0]["values"], 1000, 40, 800)
        self.assertAlmostEqual(twice, once ** 2, delta=0.05)


class SpectrumAcceptance(unittest.TestCase):
    def test_fft_scales_and_does_not_double_dc_or_nyquist(self):
        signal = tone(10, count=1000, amplitude=2)
        for scale, expected in (("peakAmplitude", 2), ("rmsTone", math.sqrt(2)), ("powerPerBin", 2)):
            result = execute("spectral.fft", [signal], {
                "window": "rectangular", "removeMean": False, "detrend": "none",
                "nfft": 1000, "scale": scale,
            })
            row = nearest(result, 10)
            self.assertAlmostEqual(row[1], expected, places=4, msg=scale)
            self.assertAlmostEqual(result["metrics"]["dominant_amplitude"], expected, places=4)
        direct = sig(np.full(32, 3.0))
        dc = execute("spectral.fft", [direct], {
            "window": "rectangular", "removeMean": False, "detrend": "none", "nfft": 32, "scale": "peakAmplitude",
        })
        self.assertAlmostEqual(dc["bins"][0][1], 3, places=6)
        nyquist = sig([1, -1] * 16)
        spectrum = execute("spectral.fft", [nyquist], {
            "window": "rectangular", "removeMean": False, "detrend": "none", "nfft": 32, "scale": "peakAmplitude",
        })
        self.assertAlmostEqual(spectrum["bins"][-1][1], 1, places=6)
        self.assertAlmostEqual(spectrum["bins"][-1][0], 500, places=6)

    def test_fft_accepts_a_transform_longer_than_8192(self):
        result = execute("spectral.fft", [tone(10, count=16, rate=16000)], {"nfft": 16384, "window": "rectangular"})
        self.assertEqual(result["resolved"]["nfft"], 16384)

    def test_psd_asd_frf_coherence_and_thd(self):
        signal = tone(10, count=1000, amplitude=2)
        psd = execute("spectral.psd", [signal], {
            "method": "periodogram", "window": "rectangular", "detrend": "none", "nfft": 1000, "output": "PSD",
        })
        self.assertAlmostEqual(psd["metrics"]["integrated_mean_square"], 2, delta=0.05)
        asd = execute("spectral.asd", [sig([0, 0])], {
            "psdFrequenciesHz": [0, 1, 2],
            "psdValues": [0.04, 0.04, 0.04],
            "psdUnit": "U",
            "sourceResultId": "psd-1",
        })
        self.assertTrue(all(abs(row[1] - 0.2) < 1e-12 for row in asd["bins"]))
        self.assertEqual(asd["metrics"]["source_result_id"], "psd-1")
        output = tone(10, count=1000, amplitude=4, name="y")
        cross = execute("spectral.csd", [signal, output], {"window": "rectangular", "segmentLength": 1000, "overlapRatio": 0, "nfft": 1000, "detrend": "none"})
        auto = nearest(psd, 10)[2]
        self.assertAlmostEqual(nearest(cross, 10)[1], 2 * auto, delta=auto * 0.05)
        for estimator in ("H1", "H2"):
            frf = execute("spectral.frf", [signal, output], {
                "estimator": estimator, "window": "rectangular", "segmentLength": 1000,
                "overlapRatio": 0, "nfft": 1000, "detrend": "none",
            })
            row = nearest(frf, 10)
            self.assertAlmostEqual(row[1], 20 * math.log10(2), delta=0.05, msg=estimator)
            self.assertAlmostEqual(row[2], 0, delta=1, msg=estimator)
        coherence = execute("spectral.coherence", [signal, output], {
            "window": "rectangular", "segmentLength": 1000, "overlapRatio": 0, "nfft": 1000, "detrend": "none",
        })
        self.assertAlmostEqual(nearest(coherence, 10)[1], 1, places=4)
        samples = np.arange(2048)
        mixed = sig(
            np.sin(2 * math.pi * 64 * samples / 2048)
            + 0.1 * np.sin(2 * math.pi * 128 * samples / 2048)
            + 0.05 * np.sin(2 * math.pi * 192 * samples / 2048),
            rate=2048,
        )
        thd = execute("spectral.thd", [mixed], {"fundamentalMode": "auto", "harmonicCount": 3, "removeMean": True})
        self.assertAlmostEqual(thd["metrics"]["thd_percent"], math.sqrt(0.1 ** 2 + 0.05 ** 2) * 100, delta=0.2)
        self.assertAlmostEqual(thd["metrics"]["thd_db"], 20 * math.log10(math.sqrt(0.0125)), delta=0.2)

    def test_spectral_peaks_find_three_tones(self):
        time = np.arange(2000) / 1000
        values = np.sin(2 * math.pi * 10 * time) + np.sin(2 * math.pi * 80 * time) + np.sin(2 * math.pi * 200 * time)
        result = execute("spectral.peaks", [sig(values)], {"source": "spectrum", "maxPeaks": 5, "minProminenceDb": 3, "minPeakDistanceHz": 20})
        found = sorted(round(row["frequencyHz"]) for row in result["tables"])
        self.assertEqual(found, [10, 80, 200])


class TimeFrequencyAcceptance(unittest.TestCase):
    def test_cwt_default_parameters_stay_finite_and_track_frequency(self):
        result = execute("timefreq.cwt", [tone(50, count=1000)])
        self.assertEqual(result["metrics"]["nonfinite_count"], 0)
        frequencies = np.asarray(result["metrics"]["frequencies_hz"])
        column = np.asarray(result["bins"][len(result["bins"]) // 2][1])
        self.assertAlmostEqual(float(frequencies[int(np.argmax(column))]), 50, delta=5)
        zeros = execute("timefreq.cwt", [sig(np.zeros(64))])
        self.assertEqual(zeros["metrics"]["nonfinite_count"], 0)
        self.assertTrue(all(value == 0 for row in zeros["bins"] for value in row[1]))
        impulse = execute("timefreq.cwt", [sig(np.r_[np.zeros(80), 1, np.zeros(80)])])
        self.assertEqual(impulse["metrics"]["nonfinite_count"], 0)
        self.assertGreater(max(max(row[1]) for row in impulse["bins"]), 0)
        rate = 1000
        count = 2000
        time = np.arange(count) / rate
        chirp = np.sin(2 * math.pi * (10 * time + (190 / 2) * time ** 2 / time[-1]))
        ridge = execute("timefreq.cwt", [sig(chirp, rate)])
        freqs = np.asarray(ridge["metrics"]["frequencies_hz"])
        early = freqs[int(np.argmax(ridge["bins"][2][1]))]
        late = freqs[int(np.argmax(ridge["bins"][-3][1]))]
        self.assertLess(early, 80)
        self.assertGreater(late, early + 50)

    def test_wvd_places_a_tone_on_its_frequency_and_shows_a_cross_term(self):
        single = execute("timefreq.wvd", [tone(50, count=512)])
        resolution = single["metrics"]["frequency_resolution_hz"]
        center = single["bins"][len(single["bins"]) // 2][1]
        peak = int(np.argmax(center)) * resolution
        self.assertAlmostEqual(peak, 50, delta=resolution * 2)
        self.assertFalse(single["resolved"]["frequency_smoothing"])
        time = np.arange(512) / 1000
        dual = execute("timefreq.wvd", [sig(np.sin(2 * math.pi * 40 * time) + np.sin(2 * math.pi * 120 * time))])
        row = np.asarray(dual["bins"][len(dual["bins"]) // 2][1])
        df = dual["metrics"]["frequency_resolution_hz"]
        peaks = [index * df for index in range(1, len(row) - 1) if row[index] > row[index - 1] and row[index] > row[index + 1] and row[index] > 0.2 * np.max(row)]
        self.assertTrue(any(abs(item - 40) <= 2 * df for item in peaks))
        self.assertTrue(any(abs(item - 120) <= 2 * df for item in peaks))
        self.assertTrue(any(abs(item - 80) <= 2 * df for item in peaks))


class DomainAcceptance(unittest.TestCase):
    def test_time_statistics_peaks_step_pulse_and_moving(self):
        stats = execute("time.statistics", [sig([1, 2, 3, 4, 5], rate=1)], {"varianceMode": "population"})
        self.assertAlmostEqual(stats["metrics"]["mean"], 3)
        self.assertAlmostEqual(stats["metrics"]["variance"], 2)
        sample = execute("time.statistics", [sig([1, 2, 3, 4, 5], rate=1)], {"varianceMode": "sample"})
        self.assertAlmostEqual(sample["metrics"]["variance"], 2.5)
        peaks = execute("time.peaks", [tone(10, count=1000)], {"direction": "positive", "minPeakDistance": 0.05})
        self.assertEqual(peaks["metrics"]["peak_count"], 10)
        rate = 2000
        time = np.arange(int(3 * rate)) / rate
        tau = 0.2
        step_at = 0.2
        response = np.where(time < step_at, 0, 1 - np.exp(-(time - step_at) / tau))
        step = execute("time.step", [sig(response, rate)], {
            "stepTime": step_at, "initialStart": 0, "initialEnd": 0.1,
            "finalStart": 2.5, "finalEnd": 2.9, "riseLower": 0.1, "riseUpper": 0.9, "settlingThreshold": 0.02,
        })
        self.assertAlmostEqual(step["metrics"]["rise_time_s"], -tau * math.log(0.1) + tau * math.log(0.9), delta=0.01)
        self.assertAlmostEqual(step["metrics"]["settling_time_s"], -tau * math.log(0.02), delta=0.01)
        wave = np.zeros(1000)
        for start in range(0, 1000, 100):
            wave[start:start + 30] = 1
        pulse = execute("time.pulse", [sig(wave)], {"measure": "dutycycle"})
        self.assertAlmostEqual(pulse["metrics"]["pulse_width_s"], 0.030, places=3)
        self.assertAlmostEqual(pulse["metrics"]["duty_cycle"], 0.30, places=2)
        moving = execute("time.moving", [sig([1, 2, 3, 4, 5], rate=1)], {"windowLengthSamples": 3, "overlapRatio": 2 / 3})
        self.assertEqual([round(row[1]) for row in moving["bins"]], [2, 3, 4])

    def test_processing_tools(self):
        mixed = tone(10, count=2000) 
        mixed = sig(mixed.values + np.sin(2 * math.pi * 50 * np.arange(2000) / 1000))
        notch = execute("signal.notch", [mixed], {"mode": "notch", "centerFrequencyHz": 50, "bandwidthHz": 4, "application": "causal"})
        self.assertGreater(sine_amplitude(notch["derived"][0]["values"], 1000, 10, 400), 0.7)
        self.assertLess(sine_amplitude(notch["derived"][0]["values"], 1000, 50, 400), 0.2)
        carrier = np.cos(2 * math.pi * 40 * np.arange(2000) / 1000)
        image = np.cos(2 * math.pi * 400 * np.arange(2000) / 1000)
        resampled = execute("signal.resample", [sig(carrier + image)], {"targetSampleRateHz": 100})
        self.assertEqual(len(resampled["derived"][0]["values"]), 200)
        self.assertAlmostEqual(sine_amplitude(resampled["derived"][0]["values"], 100, 40, 40), 1, delta=0.05)
        self.assertLess(float(np.sqrt(np.mean(np.square(resampled["derived"][0]["values"][40:-40])))), 0.8)
        smooth = execute("signal.smooth", [sig(np.full(20, 3.0))], {"method": "movingMean", "windowLengthSamples": 5})
        self.assertTrue(np.allclose(smooth["derived"][0]["values"], 3))
        rate = 100
        time = np.arange(100) / rate
        trend = execute("signal.detrend", [sig(2 * time + 3, rate)], {"method": "linear"})
        self.assertLess(float(np.nanmax(np.abs(trend["derived"][0]["values"]))), 1e-8)
        derivative = execute("signal.derivative", [sig(3 * time ** 2 + 2 * time, rate, unit="m")], {"order": 1})
        self.assertEqual(derivative["derived"][0]["unit"], "m/s")
        self.assertTrue(np.allclose(derivative["derived"][0]["values"][2:-2], 6 * time[2:-2] + 2, atol=1e-8))
        second = execute("signal.derivative", [sig(3 * time ** 2 + 2 * time, rate, unit="m")], {"order": 2})
        self.assertEqual(second["derived"][0]["unit"], "m/s²")
        self.assertTrue(np.allclose(second["derived"][0]["values"][2:-2], 6, atol=1e-6))
        constant = sig(np.full(501, 2.0), rate=100)
        integral = execute("signal.integrate", [constant], {"mode": "definite", "initialValue": 0})
        self.assertAlmostEqual(integral["metrics"]["integral"], 10, places=6)
        self.assertTrue(integral["metric_entries"][-1]["unit"].endswith("s") or "·s" in integral["metric_entries"][0]["unit"])
        reference = sig(np.random.default_rng(0).normal(size=1000), name="ref")
        delayed_values = np.zeros(1000)
        delayed_values[25:] = reference.values[:-25]
        delayed = sig(delayed_values, name="late")
        lag = execute("relate.delay", [reference, delayed], {"maxLagSeconds": 0.1, "removeMean": True})
        self.assertAlmostEqual(lag["metrics"]["delay_seconds"], 0.025, places=3)
        aligned = execute("signal.align", [reference, delayed], {"maxLagSeconds": 0.1, "removeMean": True})
        self.assertAlmostEqual(aligned["metrics"]["delay_seconds"], 0.025, places=3)
        self.assertAlmostEqual(aligned["derived"][0]["t0_seconds"], -0.025, places=3)

    def test_correlation_similarity_envelope_rpm_and_statistics(self):
        auto = execute("relate.auto", [sig([1, 2, 3], rate=1)], {"maxLagSamples": 2, "normalization": "none", "removeMean": False})
        self.assertEqual([row[1] for row in auto["bins"]], [3, 8, 14, 8, 3])
        similar = execute("relate.similarity", [sig([1, 2, 3], rate=1), sig([2, 4, 6], rate=1, name="y")])
        self.assertAlmostEqual(similar["metrics"]["pearson_r"], 1, places=6)
        self.assertAlmostEqual(similar["metrics"]["mae"], 2, places=6)
        self.assertAlmostEqual(similar["metrics"]["rmse"], math.sqrt(14 / 3), places=5)
        rate = 1000
        time = np.arange(rate) / rate
        modulated = (1 + 0.6 * np.cos(2 * math.pi * 12 * time)) * np.sin(2 * math.pi * 180 * time)
        envelope = execute("mech.envelope", [sig(modulated, rate)], {
            "lowCutHz": 100, "highCutHz": 260, "filterOrder": 4, "removeEnvelopeMean": True,
        })
        self.assertAlmostEqual(envelope["metrics"]["envelope_peak_hz"], 12, delta=1)
        self.assertAlmostEqual(envelope["metrics"]["envelope_ac_peak"], 0.6, delta=0.08)
        pulses = np.zeros(rate)
        for index in range(0, rate, round(rate / 48)):
            pulses[index:index + 2] = 1
        rpm = execute("mech.rpm", [sig(pulses, rate)], {"pulsesPerRevolution": 4, "edge": "rising"})
        finite = [row[1] for row in rpm["bins"] if row[1] is not None]
        self.assertAlmostEqual(float(np.median(finite)), 720, delta=15)
        vibration = np.zeros(rate)
        revolution = int(round(rate / 12))
        for index in range(0, rate, revolution):
            vibration[index:index + 20] = 1
        averaged = execute("mech.tsa", [sig(vibration, rate, name="vib"), sig(pulses, rate, name="pulse")], {
            "pulsesPerRevolution": 4, "samplesPerRevolution": 256,
        })
        self.assertGreater(averaged["metrics"]["revolution_count"], 8)
        self.assertLess(averaged["metrics"]["revolution_count"], 16)
        self.assertGreater(max(row[1] for row in averaged["bins"]), 0.5)
        histogram = execute("stats.histogram", [sig([0, 1, 2, 3, 4], rate=1)], {"binMode": "edges", "edges": "0,2,4"})
        self.assertEqual([row[1] for row in histogram["bins"]], [2, 3])
        sine = tone(10, count=1000, amplitude=2)
        features = execute("stats.features", [sine], {"kurtosisMode": "pearson", "varianceMode": "population"})
        self.assertAlmostEqual(features["metrics"]["rms"], math.sqrt(2), places=3)
        self.assertAlmostEqual(features["metrics"]["crest_factor"], math.sqrt(2), places=3)
        self.assertAlmostEqual(features["metrics"]["kurtosis"], 1.5, places=2)
        signal_a = sig(np.r_[np.zeros(500), np.full(500, 3)])
        # Cosine so the amplitude step is at a peak: RMS/std costs then minimize on the boundary.
        signal_b = sig(np.r_[np.cos(2 * math.pi * np.arange(500) / 50), 2 * np.cos(2 * math.pi * np.arange(500) / 50)])
        signal_c = sig(np.r_[np.full(500, 3), np.full(500, -3)])
        mean_a = execute("stats.changepoint", [signal_a], {"statistic": "mean", "maxNumChanges": 1})
        rms_a = execute("stats.changepoint", [signal_a], {"statistic": "rms", "maxNumChanges": 1})
        std_a = execute("stats.changepoint", [signal_a], {"statistic": "std", "maxNumChanges": 1})
        mean_b = execute("stats.changepoint", [signal_b], {"statistic": "mean", "maxNumChanges": 1})
        rms_b = execute("stats.changepoint", [signal_b], {"statistic": "rms", "maxNumChanges": 1})
        std_b = execute("stats.changepoint", [signal_b], {"statistic": "std", "maxNumChanges": 1})
        mean_c = execute("stats.changepoint", [signal_c], {"statistic": "mean", "maxNumChanges": 1})
        rms_c = execute("stats.changepoint", [signal_c], {"statistic": "rms", "maxNumChanges": 1})
        std_c = execute("stats.changepoint", [signal_c], {"statistic": "std", "maxNumChanges": 1})
        self.assertEqual(mean_a["tables"][0]["index"], 500)
        self.assertEqual(rms_a["tables"][0]["index"], 500)
        self.assertEqual(std_a["metrics"]["change_count"], 0)
        self.assertEqual(mean_b["metrics"]["change_count"], 0)
        self.assertEqual(rms_b["tables"][0]["index"], 500)
        self.assertEqual(std_b["tables"][0]["index"], 500)
        self.assertEqual(mean_c["tables"][0]["index"], 500)
        self.assertEqual(rms_c["metrics"]["change_count"], 0)
        self.assertEqual(std_c["metrics"]["change_count"], 0)
        kink = sig(np.r_[np.zeros(80), np.arange(80, dtype=float)])
        linear = execute("stats.changepoint", [kink], {"statistic": "linear", "maxNumChanges": 1})
        self.assertEqual(linear["tables"][0]["index"], 80)
        with self.assertRaises(ToolFailure):
            execute("stats.changepoint", [signal_a], {"maxNumChanges": 1, "minThreshold": 1})

    def test_math_units_and_guard_rails(self):
        left = sig([1, 2, 3], rate=10, name="a")
        right = sig([4, 5, 6], rate=10, name="b")
        formula = execute("math.expression", [left, right], {"expression": "2*x1+x2"})
        self.assertEqual(formula["derived"][0]["values"], [6, 9, 12])
        vector = execute("math.combine", [sig([3], rate=1), sig([4], rate=1, name="y")], {"operation": "vectorMagnitude"})
        self.assertAlmostEqual(vector["derived"][0]["values"][0], 5)
        weighted = execute("math.combine", [sig([3], rate=1), sig([4], rate=1, name="y")], {"operation": "weightedSum", "weights": "2,3"})
        self.assertAlmostEqual(weighted["derived"][0]["values"][0], 18)
        degrees = execute("math.units", [sig([180], rate=1, unit="deg")], {"sourceUnit": "deg", "targetUnit": "rad"})
        self.assertAlmostEqual(degrees["derived"][0]["values"][0], math.pi, places=6)
        speed = execute("math.units", [sig([60], rate=1, unit="rpm")], {"sourceUnit": "rpm", "targetUnit": "rad/s"})
        self.assertAlmostEqual(speed["derived"][0]["values"][0], 2 * math.pi, places=6)
        temperature = execute("math.units", [sig([0], rate=1, unit="℃")], {"sourceUnit": "℃", "targetUnit": "K"})
        self.assertAlmostEqual(temperature["derived"][0]["values"][0], 273.15, places=6)
        window = execute("math.window", [sig(np.full(11, 3.0), rate=1)], {"operation": "mean", "startTime": 2, "endTime": 4})
        self.assertAlmostEqual(window["metrics"]["mean"], 3)
        rms = execute("math.window", [sig(np.full(11, 3.0), rate=1)], {"operation": "rms", "startTime": 2, "endTime": 4})
        self.assertAlmostEqual(rms["metrics"]["rms"], 3)
        with self.assertRaises(ToolFailure):
            execute("math.expression", [sig([1, 2], rate=10), sig([1, 2], rate=20, name="y")], {"expression": "x1+x2"})
        with self.assertRaises(ToolFailure):
            execute("spectral.fft", [sig([math.inf, 1, 2])])
        with self.assertRaises(ToolFailure):
            execute("signal.filter", [tone(10, count=10)], {
                "response": "lowpass", "designFamily": "butterworth", "order": 4,
                "cutoffHz": 50, "application": "zeroPhase",
            })


if __name__ == "__main__":
    unittest.main()
