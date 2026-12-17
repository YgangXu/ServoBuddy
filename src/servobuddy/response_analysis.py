"""Paired measurements for a scatter plot or a measured H1 frequency response."""
from math import atan2, degrees, isfinite, log10, pi

from .signal_analysis import AnalysisError, MAX_FFT
from .spectral_analysis import detrend, fft, window_weights


def margins(rows, spacing):
    """First observed descending crossings. Do not interpolate across missing bins."""
    gain = phase = crossover = None
    for left, right in zip(rows, rows[1:]):
        f0, db0, p0 = left[:3]
        f1, db1, p1 = right[:3]
        if f1 - f0 > spacing * 1.01:
            continue
        if crossover is None and db0 >= 0 >= db1 and db0 > db1:
            ratio = db0 / (db0 - db1)
            crossover = f0 + ratio * (f1 - f0)
            phase = 180 + p0 + ratio * (p1 - p0)
        if gain is None and p0 >= -180 >= p1 and p0 > p1:
            gain = -(db0 + (db1 - db0) * (p0 + 180) / (p0 - p1))
    return {"gain_crossover_hz": crossover, "phase_margin_deg": phase, "gain_margin_db": gain}


def response(x, y, rate, *, segment_length, window, open_loop=False):
    n = segment_length
    if (type(n) is not int or not 16 <= n <= MAX_FFT or n & (n - 1)
            or len(x) != len(y) or len(x) < n or not isfinite(rate) or rate <= 0):
        raise AnalysisError("ANALYSIS_INVALID_FFT", "请选择不超过样本数的 2 的幂次分段长度（16–8192）")
    weights = window_weights(window, n)
    xx = [0.0] * (n // 2)
    yy = [0.0] * len(xx)
    xy = [0j] * len(xx)
    starts = range(0, len(x) - n + 1, n // 2)
    for start in starts:
        def transform(signal):
            centered = detrend(signal[start:start + n], "constant")
            return fft([v * w for v, w in zip(centered, weights)])
        a, b = transform(x), transform(y)
        for i in range(1, n // 2):
            xx[i] += abs(a[i]) ** 2
            yy[i] += abs(b[i]) ** 2
            xy[i] += a[i].conjugate() * b[i]
    threshold = max(xx) * 1e-6
    rows = []
    previous = None
    spacing = rate / n
    for i in range(1, n // 2):
        if xx[i] <= threshold or not yy[i] or not xy[i]:
            continue
        coherence = min(1.0, abs(xy[i]) ** 2 / (xx[i] * yy[i]))
        if len(starts) > 1 and coherence < 0.8:
            continue
        h = xy[i] / xx[i]
        angle = atan2(h.imag, h.real)
        if previous is not None and rows[-1][0] + spacing * 1.01 >= i * spacing:
            angle += 2 * pi * round((previous - angle) / (2 * pi))
        previous = angle
        rows.append([i * spacing, 20 * log10(abs(h)), degrees(angle), h.real, h.imag, coherence])
    if not rows:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES", "未找到有效激励或相干频点，请检查输入与输出")
    stats = {"series_columns": ["frequency_hz", "gain_db", "phase_deg", "real", "imag", "coherence"],
             "frequency_resolution_hz": spacing, "response_bins": len(rows),
             "segments": len(starts), "min_frequency_hz": rows[0][0], "max_frequency_hz": rows[-1][0]}
    if open_loop and len(starts) > 1:
        stats.update(margins(rows, spacing))
    return stats, rows
