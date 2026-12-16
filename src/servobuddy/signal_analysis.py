"""Pure, bounded time- and frequency-domain analysis."""

from math import cos, fsum, hypot, isfinite, pi, sin, sqrt
from statistics import median


VERSION = "servobuddy-dsp/1"
MAX_SAMPLES = 32768
MAX_FFT = 8192
WINDOWS = ("rectangular", "hann", "hamming")


class AnalysisError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def valid_value(value, quality):
    return quality == 0 and isfinite(value)


def statistics(samples):
    values = [value for value, quality in samples if valid_value(value, quality)]
    count = len(values)
    if not count:
        raise AnalysisError("ANALYSIS_NO_VALID_SAMPLES", "Window has no valid samples")
    mean = fsum(values) / count
    variance = fsum((value - mean) ** 2 for value in values) / count
    smallest, largest = min(values), max(values)
    deviation = sqrt(variance)
    anomalies = [offset for offset, (value, quality) in enumerate(samples)
                 if deviation and valid_value(value, quality) and abs(value - mean) > 3 * deviation]
    return {
        "mean": mean, "rms": sqrt(fsum(value * value for value in values) / count),
        "peak": max(abs(smallest), abs(largest)), "peak_to_peak": largest - smallest,
        "standard_deviation": deviation, "variance": variance,
        "minimum": smallest, "maximum": largest,
        "valid_samples": count, "excluded_samples": len(samples) - count,
        "outlier_count": len(anomalies), "first_outlier_offsets": anomalies[:16],
        "quality_counts": {str(code): sum(quality == code for _, quality in samples)
                           for code in range(5)},
    }


def _fft(values):
    output = [complex(value) for value in values]
    size = len(output)
    reverse = 0
    for index in range(1, size):
        bit = size >> 1
        while reverse & bit:
            reverse ^= bit
            bit >>= 1
        reverse ^= bit
        if index < reverse:
            output[index], output[reverse] = output[reverse], output[index]
    width = 2
    while width <= size:
        half = width // 2
        for offset in range(half):
            angle = -2 * pi * offset / width
            rotation = complex(cos(angle), sin(angle))
            for index in range(offset, size, width):
                other = index + half
                rotated = output[other] * rotation
                output[index], output[other] = output[index] + rotated, output[index] - rotated
        width *= 2
    return output


def spectrum(samples, rate_hz, *, nfft, window, remove_dc):
    size = len(samples)
    if (not 16 <= size <= nfft <= MAX_FFT or nfft & (nfft - 1)
            or window not in WINDOWS or not isfinite(rate_hz) or rate_hz <= 0):
        raise AnalysisError("ANALYSIS_INVALID_FFT", "Use 16 or more samples and a power-of-two NFFT up to 8192")
    if any(not valid_value(value, quality) for value, quality in samples):
        raise AnalysisError("ANALYSIS_NONCONTIGUOUS", "FFT requires a contiguous window of valid samples")
    dc = fsum(value for value, _ in samples) / size if remove_dc else 0
    if window == "rectangular":
        weights = [1.0] * size
    else:
        a = .5 if window == "hann" else .54
        weights = [a - (1 - a) * cos(2 * pi * i / size) for i in range(size)]
    weight_sum = fsum(weights)
    weight_power = fsum(weight * weight for weight in weights)
    signal = [(value - dc) * weight for (value, _), weight in zip(samples, weights, strict=True)]
    transformed = _fft(signal + [0.0] * (nfft - size))
    spacing = rate_hz / nfft
    bins = []
    for index, component in enumerate(transformed[:nfft // 2 + 1]):
        scale = 1 if index in (0, nfft // 2) else 2
        magnitude = hypot(component.real, component.imag)
        bins.append((index * spacing, scale * magnitude / weight_sum,
                     scale * magnitude ** 2 / (rate_hz * weight_power)))
    candidates = [i for i in range(1, len(bins)) if bins[i][1] > 0
                  and bins[i][1] > bins[i - 1][1]
                  and (i == len(bins) - 1 or bins[i][1] >= bins[i + 1][1])]
    dominant = max(candidates, key=lambda i: bins[i][1], default=None)
    harmonics = []
    excluded = {0}
    if dominant is not None:
        excluded.update(range(max(1, dominant - 2), dominant + 3))
        for order in range(2, min(11, (len(bins) - 1) // dominant + 1)):
            expected = dominant * order
            nearby = [i for i in candidates if abs(i - expected) <= 1]
            if nearby:
                index = max(nearby, key=lambda i: bins[i][1])
                if bins[index][1] >= bins[dominant][1] * .001:
                    harmonics.append({"order": order, "frequency_hz": bins[index][0],
                                      "amplitude": bins[index][1]})
                    excluded.update(range(max(1, index - 2), index + 3))
    baseline = [psd for i, (_, _, psd) in enumerate(bins) if i not in excluded]
    return {
        "valid_samples": size, "excluded_samples": 0, "rate_hz": rate_hz,
        "frequency_resolution_hz": spacing, "window": window, "nfft": nfft,
        "remove_dc": remove_dc, "overlap": 0, "sidedness": "one-sided",
        "amplitude_normalization": "coherent gain; double interior bins",
        "coherent_gain": weight_sum / size,
        "enbw_hz": rate_hz * weight_power / weight_sum ** 2,
        "dominant_frequency_hz": bins[dominant][0] if dominant is not None else None,
        "dominant_amplitude": bins[dominant][1] if dominant is not None else None,
        "harmonics": harmonics,
        "noise_floor_psd": median(baseline) if baseline else None,
        "total_psd_power": fsum(item[2] for item in bins) * spacing,
    }, bins


def correlation(left, right):
    pairs = [(a, b) for (a, aq), (b, bq) in zip(left, right, strict=True)
             if valid_value(a, aq) and valid_value(b, bq)]
    if len(pairs) < 2:
        raise AnalysisError("ANALYSIS_NO_VALID_SAMPLES", "Correlation needs two valid sample pairs")
    left_mean = fsum(a for a, _ in pairs) / len(pairs)
    right_mean = fsum(b for _, b in pairs) / len(pairs)
    xy = fsum((a - left_mean) * (b - right_mean) for a, b in pairs)
    xx = fsum((a - left_mean) ** 2 for a, _ in pairs)
    yy = fsum((b - right_mean) ** 2 for _, b in pairs)
    return {"pearson_r": max(-1.0, min(1.0, xy / sqrt(xx * yy))) if xx and yy else None,
            "valid_pairs": len(pairs), "excluded_pairs": len(left) - len(pairs)}
