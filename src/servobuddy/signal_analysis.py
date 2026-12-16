"""Pure, bounded time- and frequency-domain analysis."""

from math import cos, fsum, hypot, isfinite, pi, sin, sqrt
from statistics import median as _median


VERSION = "servobuddy-dsp/2"
IMPLEMENTATION_VERSION = "a1-statistics/1"
MAX_SAMPLES = 32768
MAX_FFT = 8192
WINDOWS = ("rectangular", "hann", "hamming")
VARIANCE_MODES = ("population", "sample")
DEFAULT_QUALITY_POLICY = {"include_codes": [0], "exclude_codes": [1, 2, 3, 4]}

# Definition identifiers frozen for A1 (§7.12.2).
DEFINITIONS = {
    "mean": "arithmetic_mean = sum(x_i)/N",
    "median": "order_statistic_median",
    "minimum": "min(x_i)",
    "maximum": "max(x_i)",
    "peak": "absolute_peak = max(|min|, |max|)",
    "peak_to_peak": "max(x_i) - min(x_i)",
    "rms": "sqrt(sum(x_i^2)/N)",
    "variance_population": "sum((x_i-mean)^2)/N",
    "variance_sample": "sum((x_i-mean)^2)/(N-1)",
    "standard_deviation_population": "sqrt(variance_population)",
    "standard_deviation_sample": "sqrt(variance_sample)",
    "skewness": "fisher_pearson_g1 = m3 / m2^(3/2); biased moment",
    "kurtosis_excess": "pearson_excess_g2 = m4/m2^2 - 3; biased moment",
}


class AnalysisError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def normalize_quality_policy(policy):
    if policy is None:
        return dict(DEFAULT_QUALITY_POLICY)
    if not isinstance(policy, dict):
        raise ValueError("quality_policy must be an object")
    include = policy.get("include_codes", policy.get("include"))
    exclude = policy.get("exclude_codes", policy.get("exclude"))
    if include is None:
        include = [0]
    if exclude is None:
        exclude = [code for code in range(5) if code not in include]
    if (not isinstance(include, list) or not isinstance(exclude, list)
            or any(type(code) is not int or code not in range(5) for code in include + exclude)):
        raise ValueError("quality_policy codes must be integers 0..4")
    if not include:
        raise ValueError("quality_policy.include_codes must not be empty")
    return {"include_codes": list(include), "exclude_codes": list(exclude)}


def valid_value(value, quality, quality_policy=None):
    policy = normalize_quality_policy(quality_policy)
    return quality in policy["include_codes"] and isfinite(value)


def _quality_counts(samples):
    counts = {str(code): 0 for code in range(5)}
    nonfinite = 0
    for value, quality in samples:
        if type(quality) is int and quality in range(5):
            counts[str(quality)] += 1
        if not isfinite(value):
            nonfinite += 1
    return counts, nonfinite


def filter_samples(samples, quality_policy=None):
    """Return (valid_values, total, valid_count, excluded_count, quality_counts, nonfinite_count)."""
    policy = normalize_quality_policy(quality_policy)
    quality_counts, nonfinite = _quality_counts(samples)
    values = [value for value, quality in samples if valid_value(value, quality, policy)]
    total = len(samples)
    valid = len(values)
    return values, total, valid, total - valid, quality_counts, nonfinite, policy


def _metric(name, value, *, unit, valid_samples, excluded_samples, definition_id):
    return {
        "name": name,
        "value": value,
        "unit": unit,
        "valid_samples": valid_samples,
        "excluded_samples": excluded_samples,
        "definition_id": definition_id,
    }


def statistics(samples, *, variance_mode, quality_policy=None, unit=None):
    """A1 time-domain statistics over a quality-filtered window.

    variance_mode must be explicitly 'population' (denominator N) or
    'sample' (denominator N-1). Non-finite values are always excluded even when
    their quality code is included.
    """
    if variance_mode not in VARIANCE_MODES:
        raise ValueError("variance_mode must be 'population' or 'sample'")
    values, total, count, excluded, quality_counts, nonfinite, policy = filter_samples(
        samples, quality_policy,
    )
    if not count:
        raise AnalysisError("ANALYSIS_NO_VALID_SAMPLES", "Window has no valid samples")
    if variance_mode == "sample" and count < 2:
        raise AnalysisError(
            "ANALYSIS_INSUFFICIENT_SAMPLES",
            "Sample variance requires at least 2 valid samples",
        )

    mean = fsum(values) / count
    centered = [value - mean for value in values]
    sum_sq = fsum(delta * delta for delta in centered)
    variance_population = sum_sq / count
    variance_sample = sum_sq / (count - 1) if count >= 2 else None
    variance = variance_population if variance_mode == "population" else variance_sample
    deviation = sqrt(variance)
    smallest, largest = min(values), max(values)
    peak = max(abs(smallest), abs(largest))
    rms = sqrt(fsum(value * value for value in values) / count)
    med = _median(values)

    # Biased Fisher-Pearson moment coefficients (g1 / excess g2).
    skewness = None
    kurtosis_excess = None
    if count >= 3 and variance_population > 0:
        m3 = fsum(delta ** 3 for delta in centered) / count
        skewness = m3 / variance_population ** 1.5
    if count >= 4 and variance_population > 0:
        m4 = fsum(delta ** 4 for delta in centered) / count
        kurtosis_excess = m4 / (variance_population ** 2) - 3
    elif count >= 4 and variance_population == 0:
        skewness = 0.0
        kurtosis_excess = 0.0
    elif count >= 3 and variance_population == 0:
        skewness = 0.0

    anomalies = [
        offset for offset, (value, quality) in enumerate(samples)
        if deviation and valid_value(value, quality, policy) and abs(value - mean) > 3 * deviation
    ]

    var_def = (
        DEFINITIONS["variance_population"] if variance_mode == "population"
        else DEFINITIONS["variance_sample"]
    )
    std_def = (
        DEFINITIONS["standard_deviation_population"] if variance_mode == "population"
        else DEFINITIONS["standard_deviation_sample"]
    )
    unit_sq = f"{unit}²" if unit else None

    metrics_list = [
        _metric("mean", mean, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["mean"]),
        _metric("median", med, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["median"]),
        _metric("minimum", smallest, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["minimum"]),
        _metric("maximum", largest, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["maximum"]),
        _metric("peak", peak, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["peak"]),
        _metric("peak_to_peak", largest - smallest, unit=unit, valid_samples=count,
                excluded_samples=excluded, definition_id=DEFINITIONS["peak_to_peak"]),
        _metric("rms", rms, unit=unit, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["rms"]),
        _metric("variance", variance, unit=unit_sq, valid_samples=count, excluded_samples=excluded,
                definition_id=var_def),
        _metric("standard_deviation", deviation, unit=unit, valid_samples=count,
                excluded_samples=excluded, definition_id=std_def),
        _metric("skewness", skewness, unit=None, valid_samples=count, excluded_samples=excluded,
                definition_id=DEFINITIONS["skewness"]),
        _metric("kurtosis_excess", kurtosis_excess, unit=None, valid_samples=count,
                excluded_samples=excluded, definition_id=DEFINITIONS["kurtosis_excess"]),
    ]

    return {
        "mean": mean,
        "median": med,
        "rms": rms,
        "peak": peak,
        "peak_to_peak": largest - smallest,
        "standard_deviation": deviation,
        "variance": variance,
        "variance_mode": variance_mode,
        "variance_population": variance_population,
        "variance_sample": variance_sample,
        "minimum": smallest,
        "maximum": largest,
        "skewness": skewness,
        "kurtosis_excess": kurtosis_excess,
        "total_samples": total,
        "valid_samples": count,
        "excluded_samples": excluded,
        "nonfinite_samples": nonfinite,
        "outlier_count": len(anomalies),
        "first_outlier_offsets": anomalies[:16],
        "quality_counts": quality_counts,
        "quality_policy": policy,
        "metrics": metrics_list,
        "algorithm_version": VERSION,
        "implementation_version": IMPLEMENTATION_VERSION,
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
        "noise_floor_psd": _median(baseline) if baseline else None,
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
