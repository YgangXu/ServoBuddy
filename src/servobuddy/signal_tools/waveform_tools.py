"""Time-frequency, mechanical, statistical and math tools for the V1.5 set."""

from __future__ import annotations

import ast
import math
import operator

import numpy as np

from .core import Signal, ToolFailure, ToolOutput, choice, finite_slice, integer, number
from .filters import apply_filter, sosfilt
from .spectral import welch_psd, window_values
from .time_domain import _derived


DB4_LO = np.array([
    0.4829629131445341, 0.8365163037378079, 0.2241438680420134, -0.12940952255126037,
])
DB4_HI = np.array([
    -0.12940952255126037, -0.2241438680420134, 0.8365163037378079, -0.4829629131445341,
])


def pulse(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = finite_slice(signal.values)
    kind = choice(parameters, "measure", ("pulsewidth", "dutycycle"), "pulsewidth")
    polarity = choice(parameters, "polarity", ("positive", "negative"), "positive")
    level = number(parameters, "midLevelPercent", 50) / 100
    high = float(np.percentile(values, 90))
    low = float(np.percentile(values, 10))
    if polarity == "negative":
        high, low = low, high
    threshold = low + (high - low) * level
    above = values >= threshold
    edges = np.diff(above.astype(int))
    rises = np.where(edges == 1)[0] + 1
    falls = np.where(edges == -1)[0] + 1
    time = signal.time_seconds()[:len(values)]
    widths = []
    pairs = list(zip(rises, falls)) if polarity == "positive" else list(zip(falls, rises))
    for start, end in pairs:
        if end <= start:
            continue
        widths.append(float(time[min(end, len(time) - 1)] - time[start]))
    out = ToolOutput(algorithm_id="time.pulse", presentation="metrics")
    out.add_metric("pulse_count", len(widths), "1")
    if widths:
        out.add_metric("pulse_width_s", float(np.mean(widths)), "s")
    if kind == "dutycycle":
        if len(rises) < 2:
            out.warn("DUTY_NA", "不完整周期不输出占空比")
        else:
            period = float(np.mean(np.diff(time[rises])))
            duty = float(np.mean(widths) / period) if period and widths else None
            out.add_metric("duty_cycle", duty, "1")
            out.add_metric("period_s", period, "s")
    out.tables = [{"widthSeconds": item} for item in widths]
    out.metrics["sample_rate_hz"] = fs
    return out


def wavelet_denoise(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    if len(values) < 32 or np.any(~np.isfinite(values)):
        raise ToolFailure("TOO_SHORT", "小波去噪至少需要 32 个有限样本")
    mode = choice(parameters, "thresholdMode", ("soft", "hard"), "soft")
    level = _dwt_max_level(len(values))
    coeffs = _dwt(values, level)
    detail = coeffs[-1]
    sigma = float(np.median(np.abs(detail - np.median(detail))) / 0.67448975)
    lam = sigma * math.sqrt(2 * math.log(len(values)))
    denoised_coeffs = [coeffs[0]]
    for detail_band in coeffs[1:]:
        if mode == "soft":
            denoised_coeffs.append(np.sign(detail_band) * np.maximum(np.abs(detail_band) - lam, 0))
        else:
            denoised_coeffs.append(np.where(np.abs(detail_band) > lam, detail_band, 0))
    restored = _idwt(denoised_coeffs)[:len(values)]
    out = _derived(signal, restored, "signal.denoise", f"{signal.name}.denoise")
    out.add_metric("noise_sigma", sigma, signal.unit or "1")
    out.add_metric("threshold", lam, signal.unit or "1")
    out.add_metric("level", level, "1")
    out.metrics["wavelet"] = "db4"
    out.metrics["sample_rate_hz"] = fs
    return out


def _dwt_max_level(length: int) -> int:
    level = 0
    while length >= 8 and level < 6:
        length //= 2
        level += 1
    return max(1, level)


def _dwt(values: np.ndarray, level: int):
    approx = values
    details = []
    for _ in range(level):
        if len(approx) % 2:
            approx = np.pad(approx, (0, 1), mode="symmetric")
        padded = np.pad(approx, (len(DB4_LO) - 1, 0), mode="symmetric")
        lo = np.convolve(padded, DB4_LO[::-1], mode="valid")[::2]
        hi = np.convolve(padded, DB4_HI[::-1], mode="valid")[::2]
        approx, detail = lo[:len(approx) // 2], hi[:len(approx) // 2]
        details.append(detail)
    return [approx, *reversed(details)]


def _idwt(coeffs: list[np.ndarray]) -> np.ndarray:
    approx = coeffs[0]
    for detail in coeffs[1:]:
        size = max(len(approx), len(detail))
        up_a = np.zeros(size * 2)
        up_d = np.zeros(size * 2)
        up_a[:len(approx) * 2:2] = approx
        up_d[:len(detail) * 2:2] = detail
        restored = np.convolve(up_a, DB4_LO, mode="same") + np.convolve(up_d, DB4_HI, mode="same")
        approx = restored[:size * 2]
    return approx


def stft_tool(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "STFT 不接受 NaN/Inf")
    window_length = integer(parameters, "windowLength", 128)
    overlap = number(parameters, "overlapRatio", 0.75)
    hop = window_length - int(round(overlap * window_length))
    if not 1 <= hop <= window_length:
        raise ToolFailure("HOP", "帧移必须在 1..窗长")
    nfft = integer(parameters, "nfft", window_length)
    if nfft < window_length:
        raise ToolFailure("NFFT", "NFFT 不得小于窗长")
    window = window_values(choice(parameters, "window", ("hann", "hamming", "blackman", "rectangular"), "hann"), window_length)
    pad = window_length
    padded = np.pad(values, (pad, pad))
    frames = []
    scale = fs * float(np.sum(window ** 2))
    for start in range(0, len(padded) - window_length + 1, hop):
        frame = padded[start:start + window_length] * window
        spec = np.fft.rfft(frame, n=nfft)
        power = (np.abs(spec) ** 2) / scale
        if nfft % 2 == 0:
            power[1:-1] *= 2
        center = (start + window_length / 2 - pad) / fs + signal.t0_seconds
        frames.append([float(center), [float(item) for item in power]])
    freqs = np.fft.rfftfreq(nfft, d=1 / fs)
    out = ToolOutput(algorithm_id="timefreq.stft", presentation="stft", series_kind="stft")
    out.bins = frames
    out.add_metric("frame_count", len(frames), "1")
    out.add_metric("bin_count", int(len(freqs)), "1")
    out.add_metric("frequency_resolution_hz", float(fs / nfft), "Hz")
    out.add_metric("time_resolution_s", hop / fs, "s")
    out.add_metric("rate_hz", fs, "Hz")
    return out


def cwt(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    if len(values) < 16 or np.any(~np.isfinite(values)):
        raise ToolFailure("TOO_SHORT", "CWT 至少需要 16 个有限样本")
    gamma = number(parameters, "gamma", 3)
    tbp = number(parameters, "timeBandwidth", 60)
    voices = integer(parameters, "voicesPerOctave", 10)
    f_min = number(parameters, "frequencyMinHz", fs / 100)
    f_max = number(parameters, "frequencyMaxHz", 0.9 * fs / 2)
    if not 0 < f_min < f_max < fs / 2:
        raise ToolFailure("NYQUIST", "小波频率范围必须在 (0, Nyquist)")
    octaves = math.log2(f_max / f_min)
    count = max(2, int(math.ceil(octaves * voices)))
    freqs = f_min * 2 ** (np.arange(count) / voices)
    beta = tbp * tbp / gamma
    nfft = int(2 ** np.ceil(np.log2(len(values) * 2)))
    spectrum = np.fft.fft(values, n=nfft)
    omega = np.fft.fftfreq(nfft, d=1 / fs) * 2 * np.pi
    matrix = []
    for frequency in freqs:
        scale = (beta / gamma) ** (1 / gamma) / (2 * np.pi * frequency)
        wavelet = np.zeros(nfft, dtype=np.complex128)
        positive = omega > 0
        w = omega[positive] * scale
        wavelet[positive] = (w ** beta) * np.exp(-w ** gamma)
        wavelet[positive] /= np.max(np.abs(wavelet[positive])) or 1
        coeff = np.fft.ifft(spectrum * wavelet)[:len(values)]
        matrix.append(np.abs(coeff))
    magnitude = np.array(matrix)
    out = ToolOutput(algorithm_id="timefreq.cwt", presentation="stft", series_kind="stft")
    time = signal.time_seconds()
    step = max(1, len(time) // 128)
    out.bins = [[float(time[index]), [float(item) for item in magnitude[:, index]]] for index in range(0, len(time), step)]
    out.add_metric("voice_count", int(len(freqs)), "1")
    out.add_metric("frame_count", len(out.bins), "1")
    out.add_metric("bin_count", int(len(freqs)), "1")
    out.add_metric("rate_hz", fs, "Hz")
    return out


def wvd(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    fs = signal.require_uniform()
    if len(values) > 8192:
        raise ToolFailure("LENGTH_LIMIT", "Wigner-Ville 本轮限制 8192 点，请先截取")
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "WVD 不接受 NaN/Inf")
    n = len(values)
    analytic = _analytic(values)
    times = min(n, 128)
    freqs = min(n, 128)
    step_t = max(1, n // times)
    matrix = []
    time = signal.time_seconds()
    for index in range(0, n, step_t):
        row = np.zeros(freqs)
        for lag in range(freqs):
            left = index - lag
            right = index + lag
            if 0 <= left < n and 0 <= right < n:
                row[lag] = np.real(analytic[right] * np.conj(analytic[left]))
        spectrum = np.fft.rfft(row, n=freqs * 2)
        matrix.append([float(time[index]), [float(item) for item in np.real(spectrum)]])
    out = ToolOutput(algorithm_id="timefreq.wvd", presentation="stft", series_kind="stft")
    out.bins = matrix
    out.add_metric("frame_count", len(matrix), "1")
    out.add_metric("bin_count", freqs + 1, "1")
    out.add_metric("rate_hz", fs, "Hz")
    out.warn("WVD_CROSS_TERMS", "多分量信号会出现交叉项，本结果不是平滑伪 WVD")
    return out


def kurtosis(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    window = integer(parameters, "windowLength", 256)
    overlap = number(parameters, "overlapRatio", 0.5)
    hop = max(1, window - int(round(overlap * window)))
    if len(values) < window + hop * 8:
        raise ToolFailure("TOO_SHORT", "谱峭度每个频点至少需要 8 帧")
    window_v = window_values("hann", window)
    frames = []
    for start in range(0, len(values) - window + 1, hop):
        frames.append(np.fft.rfft(values[start:start + window] * window_v))
    data = np.vstack(frames)
    power = np.abs(data) ** 2
    mean_power = np.mean(power, axis=0)
    fourth = np.mean(power ** 2, axis=0)
    with np.errstate(divide="ignore", invalid="ignore"):
        sk = fourth / np.maximum(mean_power, 1e-30) ** 2 - 2
    sk[~np.isfinite(sk)] = np.nan
    freqs = np.fft.rfftfreq(window, d=1 / fs)
    out = ToolOutput(algorithm_id="timefreq.kurtosis", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "spectral_kurtosis"]
    out.bins = [[float(freqs[i]), None if not np.isfinite(sk[i]) else float(sk[i])] for i in range(len(freqs))]
    valid = sk[np.isfinite(sk)]
    out.add_metric("valid_frame_count", len(frames), "1")
    if valid.size:
        peak = int(np.nanargmax(sk))
        out.add_metric("max_kurtosis_hz", float(freqs[peak]), "Hz")
    return out


def hilbert_if(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.values.astype(np.float64)
    if bool(parameters.get("bandpassEnabled", False)):
        filtered = apply_filter(signal, {
            "response": "bandpass",
            "designFamily": "butterworth",
            "order": integer(parameters, "filterOrder", 4),
            "cutoffLowHz": number(parameters, "lowCutHz", required=True),
            "cutoffHighHz": number(parameters, "highCutHz", required=True),
            "application": "causal",
        })
        values = np.array(filtered.derived[0]["values"], dtype=np.float64)
    analytic = _analytic(values)
    envelope = np.abs(analytic)
    phase = np.unwrap(np.angle(analytic))
    freq = np.full(len(values), np.nan)
    freq[1:-1] = (phase[2:] - phase[:-2]) / (2 * (1 / fs)) / (2 * np.pi)
    floor = number(parameters, "amplitudeFloorRatio", 0.01) * (np.nanmax(envelope) or 1)
    freq[envelope < floor] = np.nan
    freq[(freq < 0) | (freq > fs / 2)] = np.nan
    out = ToolOutput(algorithm_id="timefreq.instant", presentation="waveform", series_kind="waveform")
    time = signal.time_seconds()
    out.bins = [[float(time[i]), None if not np.isfinite(freq[i]) else float(freq[i])] for i in range(len(freq))]
    out.series_columns = ["time_s", "instantaneous_frequency_hz"]
    out.add_metric("valid_ratio", float(np.mean(np.isfinite(freq))), "1")
    out.warn("MULTICOMPONENT", "多分量信号应先带通分离后再估计瞬时频率")
    return out


def envelope(signal: Signal, parameters: dict) -> ToolOutput:
    filtered = apply_filter(signal, {
        "response": "bandpass",
        "designFamily": "butterworth",
        "order": integer(parameters, "filterOrder", 4),
        "cutoffLowHz": number(parameters, "lowCutHz", required=True),
        "cutoffHighHz": number(parameters, "highCutHz", required=True),
        "application": "causal",
    })
    band = np.array(filtered.derived[0]["values"], dtype=np.float64)
    env = np.abs(_analytic(band))
    if bool(parameters.get("removeEnvelopeMean", True)):
        env = env - np.nanmean(env)
    carrier = Signal(env, signal.sample_rate_hz, signal.t0_seconds, signal.unit, signal.name + ".env", signal.signal_id)
    spectrum = welch_psd(carrier, {"method": "welch"})
    out = ToolOutput(algorithm_id="mech.envelope", presentation="fft", series_kind="spectrum")
    out.bins = spectrum.bins
    out.series_columns = spectrum.series_columns
    out.derived.append(filtered.derived[0])
    out.derived.append({
        "values": env, "unit": signal.unit, "name": f"{signal.name}.envelope",
        "sample_rate_hz": signal.sample_rate_hz, "t0_seconds": signal.t0_seconds,
    })
    out.add_metric("dominant_frequency_hz", spectrum.metrics.get("shown_peak") and spectrum.metric_entries[0]["value"], "Hz")
    return out


def rpm(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    time = signal.time_seconds()
    ppr = integer(parameters, "pulsesPerRevolution", 1)
    if ppr < 1:
        raise ToolFailure("PPR", "每转脉冲数必须为正整数")
    if choice(parameters, "thresholdMode", ("auto", "manual"), "auto") == "manual":
        threshold = number(parameters, "threshold", required=True)
    else:
        finite = finite_slice(values)
        threshold = float(np.percentile(finite, 5) + np.percentile(finite, 95)) / 2
    edge = choice(parameters, "edge", ("rising", "falling"), "rising")
    above = values >= threshold
    diff = np.diff(above.astype(int))
    indexes = np.where(diff == (1 if edge == "rising" else -1))[0]
    pulse_times = []
    for index in indexes:
        y0, y1 = values[index], values[index + 1]
        if y1 == y0:
            ratio = 0
        else:
            ratio = float(np.clip((threshold - y0) / (y1 - y0), 0, 1))
        pulse_times.append(float(time[index] + ratio * (time[index + 1] - time[index])))
    if len(pulse_times) < 2:
        raise ToolFailure("PULSES", "有效脉冲少于 2 个")
    intervals = np.diff(pulse_times)
    median = np.median(intervals)
    mad = np.median(np.abs(intervals - median)) or 1e-12
    factor = number(parameters, "outlierFactor", 3)
    valid = np.abs(intervals - median) <= factor * mad
    speed = np.where(valid, 60 / (intervals * ppr), np.nan)
    out = ToolOutput(algorithm_id="mech.rpm", presentation="waveform", series_kind="waveform")
    out.bins = [[float(pulse_times[i + 1]), None if not np.isfinite(speed[i]) else float(speed[i])] for i in range(len(speed))]
    out.series_columns = ["time_s", "rpm"]
    out.add_metric("pulse_count", len(pulse_times), "1")
    out.add_metric("rejected_intervals", int(np.count_nonzero(~valid)), "1")
    out.tables = [{"time": item} for item in pulse_times]
    return out


def tsa(signals: list[Signal], parameters: dict) -> ToolOutput:
    if len(signals) < 2:
        raise ToolFailure("SECOND_CHANNEL", "同步平均需要振动信号和脉冲参考")
    vibration, pulses = signals[0], signals[1]
    pulse = rpm(pulses, parameters)
    times = [row["time"] for row in pulse.tables]
    if len(times) < 3:
        raise ToolFailure("REVOLUTIONS", "同步平均至少需要 2 转")
    samples = integer(parameters, "samplesPerRevolution", 256)
    phase = np.linspace(0, 2 * np.pi, samples, endpoint=False)
    stack = []
    vib_t = vibration.time_seconds()
    for start, end in zip(times, times[1:]):
        grid = start + (phase / (2 * np.pi)) * (end - start)
        stack.append(np.interp(grid, vib_t, vibration.values, left=np.nan, right=np.nan))
    data = np.vstack(stack)
    average = np.nanmean(data, axis=0)
    out = ToolOutput(algorithm_id="mech.tsa", presentation="waveform", series_kind="waveform")
    out.bins = [[float(phase[i]), float(average[i])] for i in range(samples)]
    out.series_columns = ["phase_rad", "tsa"]
    out.add_metric("revolution_count", len(stack), "1")
    return out


def histogram(signal: Signal, parameters: dict) -> ToolOutput:
    values = finite_slice(signal.values)
    if values.size == 0:
        raise ToolFailure("TOO_SHORT", "没有有效样本")
    mode = choice(parameters, "binMode", ("auto", "count"), "auto")
    if mode == "count":
        bins = integer(parameters, "binCount", 10)
    else:
        q75, q25 = np.percentile(values, [75, 25])
        iqr = q75 - q25
        if iqr == 0:
            bins = max(1, int(math.ceil(math.log2(values.size) + 1)))
        else:
            width = 2 * iqr / values.size ** (1 / 3)
            bins = int(np.clip(math.ceil((np.max(values) - np.min(values)) / width), 1, 200))
    counts, edges = np.histogram(values, bins=bins)
    centers = (edges[:-1] + edges[1:]) / 2
    probability = counts / counts.sum()
    pdf = counts / (counts.sum() * np.diff(edges))
    cdf = np.cumsum(probability)
    out = ToolOutput(algorithm_id="stats.histogram", presentation="waveform", series_kind="histogram")
    out.bins = [[float(centers[i]), float(counts[i])] for i in range(len(counts))]
    out.series_columns = ["center", "count"]
    out.add_metric("bin_count", int(len(counts)), "1")
    out.metrics["edges"] = edges.tolist()
    out.metrics["cdf"] = cdf.tolist()
    out.metrics["pdf"] = pdf.tolist()
    return out


def features(signal: Signal, parameters: dict) -> ToolOutput:
    values = finite_slice(signal.values)
    mean = float(np.mean(values))
    mode = choice(parameters, "varianceMode", ("sample", "population"), "sample")
    moment2 = float(np.mean((values - mean) ** 2))
    var = moment2 if mode == "population" or values.size < 2 else float(np.sum((values - mean) ** 2) / (values.size - 1))
    std = math.sqrt(var) if var else 0
    rms = float(np.sqrt(np.mean(values ** 2)))
    unit = signal.unit or "1"
    out = ToolOutput(algorithm_id="stats.features", presentation="metrics")
    out.add_metric("mean", mean, unit)
    out.add_metric("rms", rms, unit)
    out.add_metric("standard_deviation", std or None, unit)
    out.add_metric("variance", var, f"{unit}²")
    out.add_metric("peak", float(np.max(np.abs(values))), unit)
    out.add_metric("peak_to_peak", float(np.ptp(values)), unit)
    out.add_metric("crest_factor", float(np.max(np.abs(values)) / rms) if rms else None, "1")
    mean_abs = float(np.mean(np.abs(values)))
    out.add_metric("shape_factor", float(rms / mean_abs) if mean_abs else None, "1")
    if moment2 > 0:
        m3 = float(np.mean((values - mean) ** 3))
        m4 = float(np.mean((values - mean) ** 4))
        out.add_metric("skewness", m3 / moment2 ** 1.5, "1")
        kurt = m4 / moment2 ** 2
        if choice(parameters, "kurtosisMode", ("pearson", "excess"), "pearson") == "excess":
            kurt -= 3
        out.add_metric("kurtosis", kurt, "1")
    else:
        out.warn("MOMENT_NA", "二阶矩为 0，偏度和峭度无定义")
    out.add_metric("valid_samples", int(values.size), "1")
    return out


def changepoint(signal: Signal, parameters: dict) -> ToolOutput:
    values = signal.values.astype(np.float64)
    finite = np.isfinite(values)
    if np.count_nonzero(finite) < 3:
        raise ToolFailure("TOO_SHORT", "变化点检测至少需要 3 个有效点")
    if np.count_nonzero(finite) > 4096:
        raise ToolFailure("RANGE_LIMIT", "变化点检测单次区间限制为 4096 点，请缩短分析区间")
    series = values[finite]
    changes = integer(parameters, "maxNumChanges", 1)
    min_distance = integer(parameters, "minDistanceSamples", 2)
    statistic = choice(parameters, "statistic", ("mean", "rms", "std"), "mean")
    n = len(series)
    prefix = np.cumsum(series)
    prefix2 = np.cumsum(series ** 2)

    def cost(start, end):
        length = end - start
        if length < min_distance:
            return 1e300
        total = prefix[end - 1] - (prefix[start - 1] if start else 0)
        total2 = prefix2[end - 1] - (prefix2[start - 1] if start else 0)
        if statistic == "rms":
            return total2 - (math.sqrt(total2 / length) ** 2) * 0 + (total2 / length) * 0 + abs(total2 / length - (total / length) ** 2)
        mean = total / length
        sse = total2 - 2 * mean * total + length * mean ** 2
        return sse

    k = max(0, changes)
    dp = np.full((k + 1, n + 1), 1e300)
    prev = np.full((k + 1, n + 1), -1, dtype=int)
    dp[0, 0] = 0
    for end in range(min_distance, n + 1):
        dp[0, end] = cost(0, end)
    for seg in range(1, k + 1):
        for end in range((seg + 1) * min_distance, n + 1):
            best, where = 1e300, -1
            for mid in range(seg * min_distance, end - min_distance + 1):
                value = dp[seg - 1, mid] + cost(mid, end)
                if value < best:
                    best, where = value, mid
            dp[seg, end] = best
            prev[seg, end] = where
    chosen = int(np.argmin(dp[:, n]))
    points = []
    cursor, segs = n, chosen
    while segs > 0 and cursor > 0:
        cursor = int(prev[segs, cursor])
        if cursor > 0:
            points.append(cursor)
        segs -= 1
    points = sorted(points)
    time = signal.time_seconds()
    finite_index = np.where(finite)[0]
    out = ToolOutput(algorithm_id="stats.changepoint", presentation="metrics")
    out.tables = [{"index": int(finite_index[point]), "time": float(time[finite_index[point]])} for point in points if point < len(finite_index)]
    out.add_metric("change_count", len(out.tables), "1")
    out.add_metric("total_cost", float(dp[chosen, n]), "1")
    return out


def trend(signal: Signal, parameters: dict) -> ToolOutput:
    window = integer(parameters, "windowLengthSamples", 1024)
    hop = integer(parameters, "hopSamples", max(1, window // 2))
    if window < 1 or hop < 1:
        raise ToolFailure("WINDOW", "窗口和步长必须为正")
    values = signal.values.astype(np.float64)
    time = signal.time_seconds()
    rows = []
    start = 0
    while start < len(values):
        chunk = values[start:start + window]
        finite = chunk[np.isfinite(chunk)]
        if finite.size:
            center = float(time[min(len(time) - 1, start + len(chunk) // 2)])
            rows.append([
                center,
                float(np.sqrt(np.mean(finite ** 2))),
                float(np.max(np.abs(finite))),
                float(np.ptp(finite)),
            ])
        if start + window >= len(values):
            break
        start += hop
    out = ToolOutput(algorithm_id="stats.trend", presentation="waveform", series_kind="waveform")
    out.bins = rows
    out.series_columns = ["time_s", "rms", "peak", "peak_to_peak"]
    out.add_metric("segment_count", len(rows), "1")
    return out


def expression(signals: list[Signal], parameters: dict) -> ToolOutput:
    text = str(parameters.get("expression") or "").strip()
    if not text:
        raise ToolFailure("PARAM_REQUIRED", "需要表达式")
    if any(len(item.values) != len(signals[0].values) for item in signals):
        raise ToolFailure("SYNC", "公式运算的通道必须等长同步")
    names = {f"x{index + 1}": item.values.astype(np.float64) for index, item in enumerate(signals)}
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as exc:
        raise ToolFailure("EXPRESSION", "表达式无法解析") from exc
    values = _eval_expr(tree.body, names)
    out = _derived(signals[0], np.asarray(values, dtype=np.float64), "math.expression", str(parameters.get("outputName") or "formula"))
    out.metrics["expression"] = text
    if np.any(~np.isfinite(values)):
        out.warn("EXPRESSION_NAN", "表达式产生了 NaN（除零、负数开方或对数定义域）")
    return out


def combine(signals: list[Signal], parameters: dict) -> ToolOutput:
    if len(signals) < 2:
        raise ToolFailure("SECOND_CHANNEL", "组合运算至少需要两路信号")
    if any(len(item.values) != len(signals[0].values) for item in signals):
        raise ToolFailure("SYNC", "组合通道必须同步等长")
    op = choice(parameters, "operation", ("sum", "mean", "difference", "vectorMagnitude", "weightedSum"), "sum")
    data = [item.values.astype(np.float64) for item in signals]
    if op == "sum":
        values = np.sum(data, axis=0)
    elif op == "mean":
        values = np.mean(data, axis=0)
    elif op == "difference":
        values = data[0] - data[1]
    elif op == "vectorMagnitude":
        if len(data) != 3 or len({item.unit for item in signals}) != 1:
            raise ToolFailure("VECTOR", "向量模长需要 3 路相同单位的信号")
        values = np.sqrt(data[0] ** 2 + data[1] ** 2 + data[2] ** 2)
    else:
        weights = [float(part) for part in str(parameters.get("weights") or "").split(",") if part.strip()]
        if len(weights) != len(data):
            raise ToolFailure("WEIGHTS", "权重个数必须等于通道数")
        values = np.tensordot(weights, data, axes=(0, 0))
    return _derived(signals[0], values, "math.combine", f"{signals[0].name}.{op}")


_UNIT_SCALE = {
    ("mV", "V"): (1e-3, 0),
    ("V", "mV"): (1e3, 0),
    ("mA", "A"): (1e-3, 0),
    ("A", "mA"): (1e3, 0),
    ("rpm", "rad/s"): (2 * math.pi / 60, 0),
    ("rad/s", "rpm"): (60 / (2 * math.pi), 0),
    ("deg", "rad"): (math.pi / 180, 0),
    ("rad", "deg"): (180 / math.pi, 0),
    ("g", "m/s^2"): (9.80665, 0),
    ("m/s^2", "g"): (1 / 9.80665, 0),
}


def units(signal: Signal, parameters: dict) -> ToolOutput:
    source = str(parameters.get("sourceUnit") or signal.unit or "1")
    target = str(parameters.get("targetUnit") or "")
    if not target:
        raise ToolFailure("PARAM_REQUIRED", "需要目标单位")
    if (source, target) in _UNIT_SCALE:
        scale, offset = _UNIT_SCALE[(source, target)]
    elif parameters.get("scale") not in (None, ""):
        scale = number(parameters, "scale", required=True)
        offset = number(parameters, "offset", 0)
    else:
        raise ToolFailure("UNIT", f"没有 {source} → {target} 的换算，请填写 scale/offset")
    values = signal.values.astype(np.float64) * scale + offset
    out = _derived(signal, values, "math.units", f"{signal.name}.{target}", unit=target)
    out.add_metric("scale", scale, "1")
    out.add_metric("offset", offset, target)
    return out


def window_op(signal: Signal, parameters: dict) -> ToolOutput:
    op = choice(parameters, "operation", ("slice", "mean", "rms"), "slice")
    time = signal.time_seconds()
    start = number(parameters, "startTime", float(time[0]))
    end = number(parameters, "endTime", float(time[-1]))
    mask = (time >= start) & (time < end)
    if not np.any(mask):
        raise ToolFailure("WINDOW_EMPTY", "区间内没有样本")
    chunk = signal.values[mask]
    if op == "mean":
        out = ToolOutput(algorithm_id="math.window", presentation="metrics")
        finite = chunk[np.isfinite(chunk)]
        out.add_metric("mean", float(np.mean(finite)) if finite.size else None, signal.unit or "1")
        return out
    if op == "rms":
        out = ToolOutput(algorithm_id="math.window", presentation="metrics")
        finite = chunk[np.isfinite(chunk)]
        out.add_metric("rms", float(np.sqrt(np.mean(finite ** 2))) if finite.size else None, signal.unit or "1")
        return out
    values = np.full(len(signal.values), np.nan)
    values[mask] = signal.values[mask]
    return _derived(signal, values, "math.window", f"{signal.name}.slice")


def validate_model(signals: list[Signal], parameters: dict) -> ToolOutput:
    if len(signals) < 2:
        raise ToolFailure("SECOND_CHANNEL", "模型验证需要输入通道和实测输出通道")
    excite, measured = signals[0], signals[1]
    numerator = _csv(parameters.get("numerator"), "分子系数")
    denominator = _csv(parameters.get("denominator"), "分母系数")
    if abs(denominator[0]) < 1e-15:
        raise ToolFailure("MODEL", "分母首项不能为 0")
    numerator = numerator / denominator[0]
    denominator = denominator / denominator[0]
    predicted = np.zeros(len(excite.values))
    # Direct form I, zero initial condition. One-step uses measured feedback.
    mode = choice(parameters, "mode", ("simulation", "oneStepPrediction"), "simulation")
    x = excite.values.astype(np.float64)
    y = measured.values.astype(np.float64)
    b, a = numerator, denominator
    for n in range(len(x)):
        acc = 0.0
        for i, coeff in enumerate(b):
            if n - i >= 0:
                acc += coeff * x[n - i]
        for i, coeff in enumerate(a[1:], start=1):
            source = y if mode == "oneStepPrediction" else predicted
            if n - i >= 0:
                acc -= coeff * source[n - i]
        predicted[n] = acc
    residual = y - predicted
    denom = np.linalg.norm(y - np.mean(y))
    fit = None if denom == 0 else float(100 * (1 - np.linalg.norm(residual) / denom))
    out = ToolOutput(algorithm_id="system.validate", presentation="waveform", series_kind="waveform")
    out.bins = [[float(index), float(y[index]), float(predicted[index])] for index in range(len(y))]
    out.series_columns = ["index", "measured", "predicted"]
    out.add_metric("fit_percent", fit, "%")
    out.add_metric("residual_rms", float(np.sqrt(np.mean(residual ** 2))), measured.unit or "1")
    if fit is None:
        out.warn("FIT_NA", "输出为常数，拟合率分母为 0")
    return out


_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: operator.pow, ast.USub: operator.neg, ast.UAdd: operator.pos,
}
_FUNCS = {
    "abs": np.abs, "sqrt": np.sqrt, "sin": np.sin, "cos": np.cos, "tan": np.tan,
    "exp": np.exp, "log": np.log, "log10": np.log10, "min": np.minimum, "max": np.maximum,
}


def _eval_expr(node, names):
    if isinstance(node, ast.Name):
        if node.id not in names:
            raise ToolFailure("EXPRESSION", f"未知变量 {node.id}，请使用 x1、x2…")
        return names[node.id]
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval_expr(node.operand, names))
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        with np.errstate(divide="ignore", invalid="ignore"):
            return _OPS[type(node.op)](_eval_expr(node.left, names), _eval_expr(node.right, names))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS:
        args = [_eval_expr(arg, names) for arg in node.args]
        with np.errstate(divide="ignore", invalid="ignore"):
            return _FUNCS[node.func.id](*args)
    raise ToolFailure("EXPRESSION", "表达式只允许四则运算和白名单函数")


def _csv(value, label):
    try:
        numbers = [float(part) for part in str(value or "").split(",") if part.strip()]
    except ValueError as exc:
        raise ToolFailure("MODEL", f"{label}必须是逗号分隔的数字") from exc
    if not numbers:
        raise ToolFailure("PARAM_REQUIRED", f"需要{label}")
    return np.array(numbers, dtype=np.float64)


def _analytic(values: np.ndarray) -> np.ndarray:
    spectrum = np.fft.fft(values)
    h = np.zeros(len(values))
    if len(values) % 2 == 0:
        h[0] = h[len(values) // 2] = 1
        h[1:len(values) // 2] = 2
    else:
        h[0] = 1
        h[1:(len(values) + 1) // 2] = 2
    return np.fft.ifft(spectrum * h)
