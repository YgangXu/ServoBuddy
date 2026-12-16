"""A3 signal processing: calculus, pointwise math, filters, resampling and correlation (§7.12.4–7.12.5).

All functions are pure and bounded. Inputs are plain float lists that the caller has
already checked for contiguity; quality handling lives in `transforms`.
"""

from math import cos, fsum, isfinite, pi, sin, sqrt

from .signal_analysis import AnalysisError

PROCESSING_VERSION = "a3-processing/1"
MAX_FIR_TAPS = 255
IIR_ORDERS = (2, 4, 6, 8)
FILTER_KINDS = ("lowpass", "highpass", "bandpass", "bandstop", "notch")
MAX_LAG = 4096
FLOAT32_MAX = 3.4028234663852886e38


def _error(message, code="ANALYSIS_INVALID_PARAMETERS"):
    return AnalysisError(code, message)


# ---------------------------------------------------------------- calculus

def derivative(values, dt, order=1):
    """Second-order accurate central differences; second-order one-sided ends (np.gradient edge_order=2)."""
    if order not in (1, 2):
        raise _error("derivative order must be 1 or 2")
    if not isfinite(dt) or dt <= 0:
        raise _error("sample period must be positive")
    minimum = 3 if order == 1 else 4
    if len(values) < minimum:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", f"derivative order {order} needs {minimum} samples")
    result = _gradient(values, dt)
    return _gradient(result, dt) if order == 2 else result


def _gradient(values, dt):
    size = len(values)
    output = [0.0] * size
    output[0] = (-3 * values[0] + 4 * values[1] - values[2]) / (2 * dt)
    output[-1] = (3 * values[-1] - 4 * values[-2] + values[-3]) / (2 * dt)
    for index in range(1, size - 1):
        output[index] = (values[index + 1] - values[index - 1]) / (2 * dt)
    return output


def cumulative_integral(values, dt, initial=0.0):
    """Trapezoidal cumulative integral with explicit integration constant; output[0] == initial."""
    if not isfinite(dt) or dt <= 0:
        raise _error("sample period must be positive")
    if len(values) < 2:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "integration needs 2 samples")
    output = [float(initial)]
    running = float(initial)
    for left, right in zip(values, values[1:]):
        running += (left + right) * dt / 2
        output.append(running)
    return output


def definite_integral(values, dt):
    if len(values) < 2:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "integration needs 2 samples")
    return fsum((left + right) * dt / 2 for left, right in zip(values, values[1:]))


def detrend(values, mode):
    from .spectral_analysis import detrend as _detrend
    if mode not in ("constant", "linear"):
        raise _error("detrend must be 'constant' or 'linear'")
    return _detrend(values, mode)


def normalize(values, mode):
    if mode == "zscore":
        mean = fsum(values) / len(values)
        std = sqrt(fsum((value - mean) ** 2 for value in values) / len(values))
        if std == 0:
            raise AnalysisError("ANALYSIS_UNDEFINED", "z-score is undefined for a constant signal")
        return [(value - mean) / std for value in values]
    if mode == "minmax":
        low, high = min(values), max(values)
        if high == low:
            raise AnalysisError("ANALYSIS_UNDEFINED", "min-max scaling is undefined for a constant signal")
        return [(value - low) / (high - low) for value in values]
    raise _error("normalize mode must be 'zscore' or 'minmax'")


# ---------------------------------------------------------------- filter design

def fir_design(kind, cutoffs_hz, rate_hz, taps, window="hamming"):
    """Windowed-sinc linear-phase FIR (type I). Gain normalised to 1 at the passband reference."""
    from .spectral_analysis import window_weights
    if kind not in ("lowpass", "highpass", "bandpass", "bandstop"):
        raise _error("FIR kind must be lowpass, highpass, bandpass or bandstop")
    if type(taps) is not int or taps < 3 or taps % 2 == 0 or taps > MAX_FIR_TAPS:
        raise _error(f"FIR taps must be an odd integer in 3..{MAX_FIR_TAPS}")
    edges = _edges(kind, cutoffs_hz, rate_hz)
    centre = (taps - 1) / 2
    # Symmetric window of length `taps` (periodic weights of taps-1 extended by the first sample).
    periodic = window_weights(window, taps - 1)
    weights = periodic + [periodic[0]]

    def lowpass(fc):
        normalized = fc / rate_hz
        return [2 * normalized if index == centre else
                sin(2 * pi * normalized * (index - centre)) / (pi * (index - centre))
                for index in range(taps)]

    if kind == "lowpass":
        ideal = lowpass(edges[0])
    elif kind == "highpass":
        ideal = [(1.0 if index == centre else 0.0) - value for index, value in enumerate(lowpass(edges[0]))]
    elif kind == "bandpass":
        ideal = [high - low for high, low in zip(lowpass(edges[1]), lowpass(edges[0]))]
    else:
        ideal = [(1.0 if index == centre else 0.0) - (high - low)
                 for index, (high, low) in enumerate(zip(lowpass(edges[1]), lowpass(edges[0])))]
    coefficients = [value * weight for value, weight in zip(ideal, weights)]
    if kind in ("lowpass", "bandstop"):
        reference = 0.0
    elif kind == "highpass":
        reference = rate_hz / 2
    else:
        reference = sqrt(edges[0] * edges[1])
    gain = abs(frequency_response(coefficients, [1.0], reference, rate_hz))
    return [value / gain for value in coefficients]


def _edges(kind, cutoffs_hz, rate_hz):
    nyquist = rate_hz / 2
    if kind in ("lowpass", "highpass", "notch"):
        if isinstance(cutoffs_hz, (list, tuple)) and len(cutoffs_hz) == 1:
            cutoffs_hz = cutoffs_hz[0]
        if isinstance(cutoffs_hz, bool) or not isinstance(cutoffs_hz, (int, float)) or not 0 < cutoffs_hz < nyquist:
            raise _error("cutoff must be a number strictly between 0 and Nyquist")
        return (float(cutoffs_hz),)
    if (not isinstance(cutoffs_hz, (list, tuple)) or len(cutoffs_hz) != 2
            or not all(isinstance(value, (int, float)) for value in cutoffs_hz)
            or not 0 < cutoffs_hz[0] < cutoffs_hz[1] < nyquist):
        raise _error("band edges must be [f_lo, f_hi] with 0 < f_lo < f_hi < Nyquist")
    return (float(cutoffs_hz[0]), float(cutoffs_hz[1]))


def iir_design(kind, cutoffs_hz, rate_hz, order=2, q=None):
    """Second-order sections. Low/high-pass: Butterworth (bilinear, prewarped). Band/notch: RBJ biquads."""
    edges = _edges(kind, cutoffs_hz, rate_hz)
    sections = []
    if kind in ("lowpass", "highpass"):
        if order not in IIR_ORDERS:
            raise _error(f"IIR order must be one of {IIR_ORDERS}")
        for k in range(1, order // 2 + 1):
            section_q = 1 / (2 * sin((2 * k - 1) * pi / (2 * order)))
            sections.append(_rbj(kind, edges[0], rate_hz, section_q))
    elif kind in ("bandpass", "bandstop"):
        if order != 2:
            raise _error("band IIR filters are single second-order sections (order 2)")
        centre = sqrt(edges[0] * edges[1])
        sections.append(_rbj(kind, centre, rate_hz, centre / (edges[1] - edges[0])))
    else:
        if order != 2:
            raise _error("notch is a single second-order section (order 2)")
        if q is None or not isinstance(q, (int, float)) or not 0.1 <= q <= 1000:
            raise _error("notch requires q in [0.1, 1000]")
        sections.append(_rbj("notch", edges[0], rate_hz, float(q)))
    return sections


def _rbj(kind, frequency, rate_hz, q):
    w0 = 2 * pi * frequency / rate_hz
    alpha = sin(w0) / (2 * q)
    c = cos(w0)
    if kind == "lowpass":
        b = [(1 - c) / 2, 1 - c, (1 - c) / 2]
    elif kind == "highpass":
        b = [(1 + c) / 2, -(1 + c), (1 + c) / 2]
    elif kind == "bandpass":
        b = [alpha, 0.0, -alpha]
    else:  # bandstop / notch
        b = [1.0, -2 * c, 1.0]
    a = [1 + alpha, -2 * c, 1 - alpha]
    return [value / a[0] for value in b], [1.0, a[1] / a[0], a[2] / a[0]]


def frequency_response(b, a, frequency_hz, rate_hz):
    w = 2 * pi * frequency_hz / rate_hz
    numerator = sum(coefficient * complex(cos(-w * k), sin(-w * k)) for k, coefficient in enumerate(b))
    denominator = sum(coefficient * complex(cos(-w * k), sin(-w * k)) for k, coefficient in enumerate(a))
    return numerator / denominator


def design_response(design, frequencies_hz, rate_hz):
    """Complex response of an apply_filter design at each frequency (single pass)."""
    if design["type"] == "fir":
        return [frequency_response(design["taps"], [1.0], frequency, rate_hz) for frequency in frequencies_hz]
    return [sections_response(design["sections"], frequency, rate_hz) for frequency in frequencies_hz]


def sections_response(sections, frequency_hz, rate_hz):
    response = complex(1.0)
    for b, a in sections:
        response *= frequency_response(b, a, frequency_hz, rate_hz)
    return response


# ---------------------------------------------------------------- filtering

def _lfilter(b, a, values, initial):
    """Direct form I. `initial` = 'zero' or 'steady' (history equals DC steady state of values[0])."""
    order_b, order_a = len(b), len(a)
    if initial == "steady":
        dc_gain = fsum(b) / fsum(a)
        x_history = [values[0]] * (order_b - 1)
        y_history = [values[0] * dc_gain] * (order_a - 1)
    else:
        x_history = [0.0] * (order_b - 1)
        y_history = [0.0] * (order_a - 1)
    output = []
    for value in values:
        y = b[0] * value
        for k in range(1, order_b):
            y += b[k] * x_history[k - 1]
        for k in range(1, order_a):
            y -= a[k] * y_history[k - 1]
        if order_b > 1:
            x_history = [value] + x_history[:-1]
        if order_a > 1:
            y_history = [y] + y_history[:-1]
        output.append(y)
    return output


def _fir_apply(taps, values, initial):
    size = len(taps)
    history = [values[0]] * (size - 1) if initial == "steady" else [0.0] * (size - 1)
    padded = list(reversed(history)) + list(values)
    offset = size - 1
    return [fsum(taps[k] * padded[offset + index - k] for k in range(size)) for index in range(len(values))]


def apply_filter(design, values, *, direction, initial):
    """design: {'type': 'fir', 'taps': [...]} or {'type': 'iir', 'sections': [(b, a), ...]}."""
    if direction not in ("causal", "zero_phase"):
        raise _error("direction must be 'causal' or 'zero_phase'")
    if initial not in ("zero", "steady"):
        raise _error("initial state must be 'zero' or 'steady'")
    if design["type"] == "fir":
        stages = [(design["taps"], [1.0])]
        pad = 3 * len(design["taps"])
    else:
        stages = design["sections"]
        pad = 3 * (2 * len(stages) + 1)

    def run(data):
        for b, a in stages:
            data = _fir_apply(b, data, initial) if a == [1.0] else _lfilter(b, a, data, initial)
        return data

    if direction == "causal":
        return run(list(values)), {"padding": "none", "pad_length": 0}
    pad = min(pad, len(values) - 1)
    if pad < 1:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "zero-phase filtering needs at least 2 samples")
    first, last = values[0], values[-1]
    extended = ([2 * first - values[k] for k in range(pad, 0, -1)] + list(values)
                + [2 * last - values[-1 - k] for k in range(1, pad + 1)])
    forward = run(extended)
    backward = run(forward[::-1])[::-1]
    return backward[pad:pad + len(values)], {"padding": "odd_reflection", "pad_length": pad}


# ---------------------------------------------------------------- resampling and alignment

def decimate(values, factor, rate_hz, taps=63):
    if type(factor) is not int or not 2 <= factor <= 64:
        raise _error("decimation factor must be an integer in 2..64")
    if len(values) < 2 * factor:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "too few samples to decimate")
    cutoff = 0.8 * (rate_hz / 2) / factor
    coefficients = fir_design("lowpass", cutoff, rate_hz, taps)
    filtered, padding = apply_filter({"type": "fir", "taps": coefficients}, values,
                                     direction="zero_phase", initial="steady")
    return filtered[::factor], {"anti_alias": {"family": "fir_windowed_sinc", "window": "hamming",
                                               "taps": taps, "cutoff_hz": cutoff,
                                               "direction": "zero_phase", **padding}}


def upsample_linear(values, factor):
    if type(factor) is not int or not 2 <= factor <= 64:
        raise _error("upsampling factor must be an integer in 2..64")
    if len(values) < 2:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "too few samples to interpolate")
    output = []
    for left, right in zip(values, values[1:]):
        output.extend(left + (right - left) * step / factor for step in range(factor))
    output.append(values[-1])
    return output


# ---------------------------------------------------------------- correlation

def cross_correlation(x, y, max_lag, normalization="coefficient"):
    """r[k] = sum_n (x[n]-mx)(y[n+k]-my) / D. Positive k: y lags x (y[n+k] ~ x[n])."""
    size = len(x)
    if len(y) != size:
        raise _error("correlation inputs must have equal length")
    if size < 2:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "correlation needs 2 samples")
    if type(max_lag) is not int or not 0 <= max_lag < size or max_lag > MAX_LAG:
        raise _error(f"max_lag must be an integer in 0..min(N-1, {MAX_LAG})")
    mx, my = fsum(x) / size, fsum(y) / size
    dx = [value - mx for value in x]
    dy = [value - my for value in y]
    sx, sy = sqrt(fsum(v * v for v in dx) / size), sqrt(fsum(v * v for v in dy) / size)
    if normalization == "coefficient":
        if sx == 0 or sy == 0:
            raise AnalysisError("ANALYSIS_UNDEFINED", "correlation coefficient is undefined for a constant signal")
    elif normalization not in ("biased", "unbiased"):
        raise _error("normalization must be 'coefficient', 'biased' or 'unbiased'")
    series = []
    for lag in range(-max_lag, max_lag + 1):
        start, stop = max(0, -lag), min(size, size - lag)
        total = fsum(dx[n] * dy[n + lag] for n in range(start, stop))
        if normalization == "coefficient":
            value = total / (size * sx * sy)
        elif normalization == "biased":
            value = total / size
        else:
            value = total / (stop - start)
        series.append((lag, value))
    best_lag, best = max(series, key=lambda item: (item[1], -abs(item[0])))
    return {
        "normalization": normalization,
        "lag_convention": "positive lag: second signal lags first (y[n+k] ~ x[n])",
        "max_lag": max_lag,
        "best_lag_samples": best_lag,
        "best_value": best,
        "zero_lag_value": series[max_lag][1],
        "covariance_population": fsum(a * b for a, b in zip(dx, dy)) / size,
    }, series


# ---------------------------------------------------------------- transient measurements

def step_metrics(values, dt, *, initial=None, final=None, reference_samples=8,
                 low_pct=10.0, high_pct=90.0, settling_band_pct=2.0):
    """Rise/fall time, overshoot, peak time and settling time with linear-interpolated crossings."""
    size = len(values)
    if size < 4:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "transient measurement needs 4 samples")
    if type(reference_samples) is not int or not 1 <= reference_samples <= size // 2:
        raise _error("reference_samples must be in 1..N/2")
    if not 0 <= low_pct < high_pct <= 100 or not 0 < settling_band_pct < 100:
        raise _error("require 0 <= low_pct < high_pct <= 100 and 0 < settling_band_pct < 100")
    start = float(initial) if initial is not None else fsum(values[:reference_samples]) / reference_samples
    end = float(final) if final is not None else fsum(values[-reference_samples:]) / reference_samples
    step = end - start
    if step == 0:
        raise AnalysisError("ANALYSIS_UNDEFINED", "transient measurement needs a nonzero step")
    rising = step > 0
    normalized = [(value - start) / step for value in values]

    def crossing(level):
        for index in range(1, size):
            left, right = normalized[index - 1], normalized[index]
            if left < level <= right:
                return (index - 1 + (level - left) / (right - left)) * dt
        return None

    low, high = crossing(low_pct / 100), crossing(high_pct / 100)
    peak_index = max(range(size), key=lambda index: normalized[index])
    overshoot = max(0.0, (normalized[peak_index] - 1) * 100)
    band = settling_band_pct / 100
    outside = [index for index in range(size) if abs(normalized[index] - 1) > band]
    if not outside:
        settling = 0.0
    elif outside[-1] == size - 1:
        settling = None
    else:
        index = outside[-1]
        left, right = abs(normalized[index] - 1), abs(normalized[index + 1] - 1)
        settling = (index + (left - band) / (left - right)) * dt
    rise = high - low if low is not None and high is not None else None
    return {
        "direction": "rising" if rising else "falling",
        "initial_value": start, "final_value": end, "step_size": step,
        "rise_time_s" if rising else "fall_time_s": rise,
        "overshoot_pct": overshoot,
        "peak_time_s": peak_index * dt,
        "peak_value": values[peak_index],
        "settling_time_s": settling,
        "parameters": {"low_pct": low_pct, "high_pct": high_pct, "settling_band_pct": settling_band_pct,
                       "reference_samples": reference_samples,
                       "initial": "explicit" if initial is not None else "mean of first reference_samples",
                       "final": "explicit" if final is not None else "mean of last reference_samples"},
        "definitions": {
            "rise_time": "time between low_pct and high_pct crossings of the normalised step (linear interpolation)",
            "overshoot": "max(0, (peak-final)/(final-initial)) * 100 %",
            "settling_time": "first time after which the signal stays within ±band of final",
        },
    }


def to_float32_quality(value):
    """Return (value, quality) after float32 range check; overflow/non-finite -> DECODE_ERROR."""
    if not isfinite(value) or abs(value) > FLOAT32_MAX:
        return 0.0, 3
    return value, 0
