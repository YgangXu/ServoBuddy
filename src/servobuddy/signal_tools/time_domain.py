"""Time-domain measurements and preprocessing that do not design filters."""

from __future__ import annotations

import numpy as np

from .core import Signal, ToolFailure, ToolOutput, choice, finite_slice, integer, number


def statistics(signal: Signal, parameters: dict) -> ToolOutput:
    values = finite_slice(signal.values)
    if values.size == 0:
        raise ToolFailure("TOO_SHORT", "有效样本数为 0")
    mode = choice(parameters, "varianceMode", ("sample", "population"), "sample")
    mean = float(np.mean(values))
    var_pop = float(np.mean((values - mean) ** 2))
    var = var_pop if mode == "population" or values.size < 2 else float(np.sum((values - mean) ** 2) / (values.size - 1))
    std = float(np.sqrt(var)) if values.size >= 2 or mode == "population" else None
    unit = signal.unit or "1"
    out = ToolOutput(algorithm_id="time.statistics", presentation="metrics")
    out.add_metric("mean", mean, unit)
    out.add_metric("median", float(np.median(values)), unit)
    out.add_metric("maximum", float(np.max(values)), unit)
    out.add_metric("minimum", float(np.min(values)), unit)
    out.add_metric("rms", float(np.sqrt(np.mean(values ** 2))), unit)
    out.add_metric("standard_deviation", std, unit)
    out.add_metric("variance", var if std is not None or mode == "population" else None, f"{unit}²")
    out.add_metric("peak_to_peak", float(np.max(values) - np.min(values)), unit)
    out.add_metric("valid_samples", int(values.size), "1")
    if values.size < 2 and mode == "sample":
        out.warn("STD_NA", "样本标准差至少需要 2 点")
    return out


def _local_maxima(values: np.ndarray) -> list[int]:
    indexes = []
    index = 1
    while index < len(values) - 1:
        if values[index] > values[index - 1] and values[index] > values[index + 1]:
            indexes.append(index)
            index += 1
            continue
        if values[index] > values[index - 1] and values[index] == values[index + 1]:
            end = index
            while end + 1 < len(values) and values[end + 1] == values[index]:
                end += 1
            if end + 1 < len(values) and values[end] > values[end + 1]:
                indexes.append(index + (end - index) // 2)
            index = end + 1
            continue
        index += 1
    return indexes


def _prominence(values: np.ndarray, index: int) -> tuple[float, bool]:
    peak = values[index]
    left = index
    while left > 0 and values[left] <= peak:
        left -= 1
        if values[left] > peak:
            break
    right = index
    boundary = left == 0 or right == len(values) - 1
    while right < len(values) - 1 and values[right] <= peak:
        right += 1
    left_base = np.min(values[left:index + 1]) if left < index else values[index]
    # baseline is the higher of the two valley floors (lower of the higher sides)
    left_min = np.min(values[left:index + 1])
    right_min = np.min(values[index:right + 1])
    baseline = max(left_min, right_min)
    return float(peak - baseline), left == 0 or right == len(values) - 1


def peaks(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    if np.any(np.isinf(values)):
        raise ToolFailure("NONFINITE", "峰值检测不接受 Inf")
    time = signal.time_seconds()
    direction = choice(parameters, "direction", ("positive", "negative", "both"), "positive")
    min_height = number(parameters, "minPeakHeight", None)
    min_prom = number(parameters, "minPeakProminence", None)
    min_distance = number(parameters, "minPeakDistance", 0)
    max_peaks = integer(parameters, "maxPeaks", 0)
    found = []
    segments = np.ma.clump_unmasked(np.ma.masked_invalid(values))
    for segment in segments:
        if segment.stop - segment.start < 3:
            continue
        chunk = values[segment]
        directions = []
        if direction in ("positive", "both"):
            directions.append((chunk, "positive", 1))
        if direction in ("negative", "both"):
            directions.append((-chunk, "negative", -1))
        for series, name, sign in directions:
            for index in _local_maxima(series):
                absolute = segment.start + index
                prominence, boundary = _prominence(series, index)
                height = float(values[absolute])
                if min_height is not None and sign * height < min_height:
                    continue
                if min_prom is not None and prominence < min_prom:
                    continue
                found.append({
                    "index": int(absolute),
                    "time": float(time[absolute]),
                    "value": height,
                    "prominence": float(prominence),
                    "direction": name,
                    "isBoundaryAffected": bool(boundary or absolute in (segment.start, segment.stop - 1)),
                })
    found.sort(key=lambda item: (-item["prominence"], item["index"]))
    kept = []
    for peak in found:
        if all(abs(peak["time"] - other["time"]) >= min_distance for other in kept):
            kept.append(peak)
    if max_peaks:
        kept = kept[:max_peaks]
    kept.sort(key=lambda item: item["time"])
    out = ToolOutput(algorithm_id="time.peaks", presentation="metrics")
    out.tables = kept
    out.add_metric("peak_count", len(kept), "1")
    return out


def step_response(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    time = signal.time_seconds()
    step_time = number(parameters, "stepTime", required=True)
    initial = _window_mean(time, values, parameters.get("initialStart"), parameters.get("initialEnd"), "初值窗口")
    final = _window_mean(time, values, parameters.get("finalStart"), parameters.get("finalEnd"), "终值窗口")
    delta = final - initial
    scale = 1e-12 * max(1, abs(initial), abs(final))
    if abs(delta) < scale:
        raise ToolFailure("NO_STEP", "初值与终值过近，阶跃无定义")
    response = (values - initial) / delta
    lower = number(parameters, "riseLower", 0.1)
    upper = number(parameters, "riseUpper", 0.9)
    threshold = number(parameters, "settlingThreshold", 0.02)
    after = np.where(time >= step_time)[0]
    if after.size < 2:
        raise ToolFailure("TOO_SHORT", "阶跃时刻之后样本不足")
    rise = _crossing_time(time, response, after, lower, upper)
    overshoot = float(max(0, np.nanmax(response[after]) - 1) * 100)
    undershoot = float(min(0, np.nanmin(response[after])) * 100)
    band = abs(delta) * threshold
    inside = np.abs(values[after] - final) <= band
    if not np.any(inside):
        settling = None
    else:
        last_out = np.where(~inside)[0]
        if last_out.size == 0:
            settling = float(time[after[0]] - step_time)
        elif last_out[-1] == len(inside) - 1:
            settling = None
        else:
            settling = float(time[after[last_out[-1] + 1]] - step_time)
    deviation = np.abs(values - initial)
    peak_index = after[int(np.nanargmax(deviation[after]))]
    out = ToolOutput(algorithm_id="time.step", presentation="metrics")
    unit = signal.unit or "1"
    out.add_metric("initial_value", initial, unit)
    out.add_metric("final_value", final, unit)
    out.add_metric("step_size", delta, unit)
    out.add_metric("rise_time_s", rise, "s")
    out.add_metric("settling_time_s", settling, "s")
    out.add_metric("overshoot_pct", overshoot, "%")
    out.add_metric("undershoot_percent", undershoot, "%")
    out.add_metric("peak_value", float(deviation[peak_index]), unit)
    out.add_metric("peak_time_s", float(time[peak_index]), "s")
    if settling is None:
        out.warn("SETTLING_NA", "记录结束时仍未停留在调节带内")
    return out


def _window_mean(time, values, start, end, label):
    if start in (None, "") or end in (None, ""):
        raise ToolFailure("PARAM_REQUIRED", f"需要{label}")
    start, end = float(start), float(end)
    mask = (time >= start) & (time < end) & np.isfinite(values)
    if not np.any(mask):
        raise ToolFailure("WINDOW_EMPTY", f"{label}没有有效样本")
    return float(np.mean(values[mask]))


def _crossing_time(time, response, after, lower, upper):
    segment_t = time[after]
    segment_y = response[after]

    def cross(level):
        for index in range(len(segment_y) - 1):
            y0, y1 = segment_y[index], segment_y[index + 1]
            if not np.isfinite(y0) or not np.isfinite(y1):
                continue
            if (y0 - level) * (y1 - level) <= 0 and y1 != y0:
                ratio = (level - y0) / (y1 - y0)
                return float(segment_t[index] + ratio * (segment_t[index + 1] - segment_t[index]))
        return None

    low = cross(lower)
    high = cross(upper)
    if low is None or high is None:
        return None
    return abs(high - low)


def moving_stats(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    window = integer(parameters, "windowLengthSamples", 11)
    overlap = number(parameters, "overlapRatio", 0.5)
    if window < 1 or window > len(values):
        raise ToolFailure("WINDOW", "窗口长度必须为正且不超过数据长度")
    if not 0 <= overlap < 1:
        raise ToolFailure("OVERLAP", "重叠率必须在 [0, 1)")
    hop = max(1, int(round(window * (1 - overlap))))
    time = signal.time_seconds()
    rows = []
    for start in range(0, len(values) - window + 1, hop):
        chunk = values[start:start + window]
        finite = chunk[np.isfinite(chunk)]
        if finite.size == 0:
            continue
        center = float(time[start + window // 2])
        rows.append([center, float(np.mean(finite)), float(np.sqrt(np.mean(finite ** 2)))])
    out = ToolOutput(algorithm_id="time.moving", presentation="waveform", series_kind="waveform")
    out.series_columns = ["time_s", "mean", "rms"]
    out.bins = rows
    out.add_metric("window_length", window, "1")
    out.add_metric("hop", hop, "1")
    return out


def smooth(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    method = choice(parameters, "method", ("movingMean", "movingMedian", "savgol"), "movingMean")
    window = integer(parameters, "windowLengthSamples", 11)
    if window % 2 == 0:
        raise ToolFailure("WINDOW", "平滑窗口必须是奇数")
    if window < 3 or window > len(values):
        raise ToolFailure("WINDOW", "窗口长度不合法")
    half = window // 2
    output = np.full(len(values), np.nan)
    if method == "savgol":
        poly = integer(parameters, "polynomialOrder", 3)
        if poly >= window:
            raise ToolFailure("ORDER", "SG 阶数必须小于窗口长度")
        basis = np.vander(np.arange(window) - half, N=poly + 1, increasing=True)
        for index in range(len(values)):
            left = max(0, index - half)
            right = min(len(values), index + half + 1)
            chunk_x = np.arange(left, right) - index
            chunk_y = values[left:right]
            mask = np.isfinite(chunk_y)
            if np.count_nonzero(mask) <= poly:
                continue
            design = np.vander(chunk_x[mask], N=poly + 1, increasing=True)
            coeff, *_ = np.linalg.lstsq(design, chunk_y[mask], rcond=None)
            output[index] = coeff[0]
    else:
        for index in range(len(values)):
            left = max(0, index - half)
            right = min(len(values), index + half + 1)
            chunk = values[left:right]
            chunk = chunk[np.isfinite(chunk)]
            if chunk.size == 0:
                continue
            output[index] = np.mean(chunk) if method == "movingMean" else np.median(chunk)
    return _derived(signal, output, "time.smooth", f"{signal.name}.smooth")


def detrend(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    method = choice(parameters, "method", ("constant", "linear", "polynomial"), "linear")
    order = 0 if method == "constant" else 1 if method == "linear" else integer(parameters, "polynomialOrder", 2)
    mask = np.isfinite(values)
    if np.count_nonzero(mask) <= order:
        raise ToolFailure("TOO_SHORT", "有效样本数必须大于多项式阶数")
    time = signal.time_seconds()
    centered = time - np.mean(time[mask])
    design = np.vander(centered[mask], N=order + 1, increasing=True)
    coeff, residuals, rank, _ = np.linalg.lstsq(design, values[mask], rcond=None)
    if rank < order + 1:
        raise ToolFailure("FIT_ILL", "拟合矩阵病态，已拒绝静默成功")
    trend = np.full(len(values), np.nan)
    trend[mask] = np.vander(centered[mask], N=order + 1, increasing=True) @ coeff
    detrended = values - trend
    out = _derived(signal, detrended, "time.detrend", f"{signal.name}.detrend")
    out.derived.append({
        "values": trend, "unit": signal.unit, "name": f"{signal.name}.trend",
        "sample_rate_hz": signal.sample_rate_hz, "t0_seconds": signal.t0_seconds,
    })
    out.metrics["coefficients"] = coeff.tolist()
    return out


def derivative(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    if len(values) < 3:
        raise ToolFailure("TOO_SHORT", "微分至少需要 3 点")
    order = integer(parameters, "order", 1)
    if order not in (1, 2):
        raise ToolFailure("ORDER", "微分阶次只支持 1 或 2")
    dt = 1 / fs
    output = np.full(len(values), np.nan)
    if order == 1:
        output[1:-1] = (values[2:] - values[:-2]) / (2 * dt)
        if choice(parameters, "boundary", ("invalid", "oneSided"), "invalid") == "oneSided":
            output[0] = (values[1] - values[0]) / dt
            output[-1] = (values[-1] - values[-2]) / dt
    else:
        output[1:-1] = (values[2:] - 2 * values[1:-1] + values[:-2]) / dt ** 2
    unit = f"{signal.unit or '1'}/s" if order == 1 else f"{signal.unit or '1'}/s²"
    out = _derived(signal, output, "time.derivative", f"{signal.name}.d{order}", unit=unit)
    out.warn("DERIVATIVE_NOISE", "微分会放大高频噪声")
    return out


def integrate(signal: Signal, parameters: dict) -> ToolOutput:
    time = signal.time_seconds()
    values = signal.values.astype(np.float64)
    if len(values) < 2 or np.any(np.diff(time) <= 0):
        raise ToolFailure("TIMEBASE_ORDER", "积分需要严格递增的时间轴")
    initial = number(parameters, "initialValue", 0)
    mode = choice(parameters, "mode", ("cumulative", "definite"), "cumulative")
    series = values.copy()
    if bool(parameters.get("removeBias", False)):
        start = number(parameters, "biasStart", required=True)
        end = number(parameters, "biasEnd", required=True)
        mask = (time >= start) & (time < end) & np.isfinite(series)
        if not np.any(mask):
            raise ToolFailure("WINDOW_EMPTY", "偏置区间没有有效样本")
        bias = float(np.mean(series[mask]))
        series = series - bias
    else:
        bias = 0.0
    cumulative = np.full(len(series), np.nan)
    cumulative[0] = initial if np.isfinite(series[0]) else np.nan
    for index in range(1, len(series)):
        if not np.isfinite(series[index]) or not np.isfinite(series[index - 1]) or not np.isfinite(cumulative[index - 1]):
            cumulative[index] = np.nan
            continue
        cumulative[index] = cumulative[index - 1] + (series[index] + series[index - 1]) * (time[index] - time[index - 1]) / 2
    unit = f"{signal.unit or '1'}·s"
    if mode == "definite":
        finite = cumulative[np.isfinite(cumulative)]
        if finite.size == 0:
            raise ToolFailure("TOO_SHORT", "无法形成积分")
        out = ToolOutput(algorithm_id="time.integrate", presentation="metrics")
        out.add_metric("integral", float(finite[-1] - initial), unit)
        out.add_metric("bias_estimate", bias, signal.unit or "1")
        return out
    out = _derived(signal, cumulative, "time.integrate", f"{signal.name}.integral", unit=unit)
    out.add_metric("bias_estimate", bias, signal.unit or "1")
    out.warn("INTEGRATOR_DRIFT", "积分会累积偏置")
    return out


def resample(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    target = number(parameters, "targetSampleRateHz", required=True)
    if target <= 0:
        raise ToolFailure("RATE", "目标采样率必须为正")
    values = signal.values.astype(np.float64)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "重采样不接受 NaN/Inf")
    ratio = target / fs
    from math import gcd
    p, q = _rational(ratio)
    up = np.zeros(len(values) * p)
    up[::p] = values
    cutoff = min(fs, target) / 2 * 0.9
    kernel = _window_sinc(min(64, max(8, integer(parameters, "filterOrder", 8) * 4 + 1)), cutoff, fs * p)
    filtered = np.convolve(up, kernel, mode="same")
    output = filtered[::q] * p
    duration = (len(values) - 1) / fs
    out = _derived(signal, output, "time.resample", f"{signal.name}.resampled", rate=target)
    out.add_metric("p", p, "1")
    out.add_metric("q", q, "1")
    out.add_metric("sample_rate_hz", target, "Hz")
    out.metrics["duration_s"] = duration
    return out


def interpolate(signal: Signal, parameters: dict) -> ToolOutput:
    time = signal.time_seconds()
    values = signal.values.astype(np.float64)
    method = choice(parameters, "method", ("linear", "nearest", "pchip", "spline"), "linear")
    mode = choice(parameters, "targetMode", ("fillMissing", "newRate"), "fillMissing")
    if mode == "newRate":
        target_fs = number(parameters, "targetSampleRateHz", required=True)
        if target_fs <= 0:
            raise ToolFailure("RATE", "目标采样率必须为正")
        grid = np.arange(time[0], time[-1], 1 / target_fs)
    else:
        grid = time
    known = np.isfinite(values)
    if np.count_nonzero(known) < 2:
        raise ToolFailure("TOO_SHORT", "插值至少需要 2 个已知点")
    filled = _interp(time[known], values[known], grid, method)
    outside = (grid < time[known][0]) | (grid > time[known][-1])
    filled[outside] = np.nan
    mask = ~np.isfinite(np.interp(grid, time, values.astype(float), left=np.nan, right=np.nan))
    # interpolated where original sample was missing or the grid is new
    out = _derived(signal, filled, "time.interpolate", f"{signal.name}.interp", rate=number(parameters, "targetSampleRateHz", signal.sample_rate_hz) if mode == "newRate" else signal.sample_rate_hz)
    out.add_metric("filled_count", int(np.count_nonzero(np.isfinite(filled)) ), "1")
    out.metrics["method"] = method
    return out


def align(reference: Signal, target: Signal, parameters: dict) -> ToolOutput:
    from .relate import cross_correlation
    result = cross_correlation(reference, target, {**parameters, "normalization": "coeff"})
    delay = result.metrics.get("peak_lag_seconds") or 0
    shifted = target.timestamps + delay if target.timestamps is not None else None
    out = ToolOutput(algorithm_id="time.align", presentation="derived")
    out.derived.append({
        "values": target.values,
        "unit": target.unit,
        "name": f"{target.name}.aligned",
        "sample_rate_hz": target.sample_rate_hz,
        "t0_seconds": target.t0_seconds + delay,
        "timestamps": shifted,
    })
    out.add_metric("delay_seconds", delay, "s")
    out.add_metric("correlation_peak", result.metrics.get("correlation_peak"), "1")
    if abs(result.metrics.get("correlation_peak") or 0) < 0.1:
        out.warn("WEAK_ALIGNMENT", "相关峰值低于 0.1")
    return out


def _derived(signal: Signal, values: np.ndarray, algorithm: str, name: str, unit=None, rate=None) -> ToolOutput:
    out = ToolOutput(algorithm_id=algorithm, presentation="derived")
    out.derived.append({
        "values": values,
        "unit": signal.unit if unit is None else unit,
        "name": name,
        "sample_rate_hz": signal.sample_rate_hz if rate is None else rate,
        "t0_seconds": signal.t0_seconds,
    })
    finite = values[np.isfinite(values)]
    if finite.size:
        out.add_metric("rms", float(np.sqrt(np.mean(finite ** 2))), unit or signal.unit or "1")
    return out


def _rational(ratio: float, limit: int = 10000):
    from fractions import Fraction
    frac = Fraction(ratio).limit_denominator(limit)
    if frac.numerator > limit or frac.denominator > limit or frac.numerator <= 0:
        raise ToolFailure("RATIO", "P/Q 超出 10000 或不是正有理数")
    return frac.numerator, frac.denominator


def _window_sinc(taps: int, cutoff_hz: float, fs: float) -> np.ndarray:
    if taps % 2 == 0:
        taps += 1
    m = np.arange(taps) - (taps - 1) / 2
    kernel = np.sinc(2 * (cutoff_hz / fs) * m) * 2 * (cutoff_hz / fs)
    kernel *= np.hamming(taps)
    return kernel / np.sum(kernel)


def _interp(x, y, grid, method):
    if method == "nearest":
        indexes = np.searchsorted(x, grid, side="left")
        indexes = np.clip(indexes, 1, len(x) - 1)
        left = indexes - 1
        choose_left = np.abs(grid - x[left]) <= np.abs(x[indexes] - grid)
        picked = np.where(choose_left, left, indexes)
        return y[picked]
    if method == "linear":
        return np.interp(grid, x, y)
    if method == "pchip":
        return _pchip(x, y, grid)
    return _spline(x, y, grid)


def _pchip(x, y, grid):
    h = np.diff(x)
    delta = np.diff(y) / h
    slopes = np.zeros_like(y)
    slopes[1:-1] = np.where(delta[1:] * delta[:-1] <= 0, 0, 2 / (1 / delta[:-1] + 1 / delta[1:]))
    slopes[0] = delta[0]
    slopes[-1] = delta[-1]
    result = np.empty_like(grid)
    for index, point in enumerate(grid):
        place = np.searchsorted(x, point) - 1
        place = int(np.clip(place, 0, len(h) - 1))
        t = (point - x[place]) / h[place]
        h00 = 2 * t ** 3 - 3 * t ** 2 + 1
        h10 = t ** 3 - 2 * t ** 2 + t
        h01 = -2 * t ** 3 + 3 * t ** 2
        h11 = t ** 3 - t ** 2
        result[index] = h00 * y[place] + h10 * h[place] * slopes[place] + h01 * y[place + 1] + h11 * h[place] * slopes[place + 1]
    return result


def _spline(x, y, grid):
    # Natural cubic spline on the known points.
    n = len(x) - 1
    h = np.diff(x)
    a = y.copy()
    alpha = np.zeros(n + 1)
    for i in range(1, n):
        alpha[i] = 3 / h[i] * (a[i + 1] - a[i]) - 3 / h[i - 1] * (a[i] - a[i - 1])
    l = np.ones(n + 1)
    mu = np.zeros(n + 1)
    z = np.zeros(n + 1)
    for i in range(1, n):
        l[i] = 2 * (x[i + 1] - x[i - 1]) - h[i - 1] * mu[i - 1]
        mu[i] = h[i] / l[i]
        z[i] = (alpha[i] - h[i - 1] * z[i - 1]) / l[i]
    c = np.zeros(n + 1)
    b = np.zeros(n)
    d = np.zeros(n)
    for j in range(n - 1, -1, -1):
        c[j] = z[j] - mu[j] * c[j + 1]
        b[j] = (a[j + 1] - a[j]) / h[j] - h[j] * (c[j + 1] + 2 * c[j]) / 3
        d[j] = (c[j + 1] - c[j]) / (3 * h[j])
    result = np.empty_like(grid)
    for index, point in enumerate(grid):
        place = int(np.clip(np.searchsorted(x, point) - 1, 0, n - 1))
        dx = point - x[place]
        result[index] = a[place] + b[place] * dx + c[place] * dx ** 2 + d[place] * dx ** 3
    return result
