"""IIR/FIR design through SciPy, applied causally or as offline zero-phase."""

from __future__ import annotations

import numpy as np
from scipy import signal as scipy_signal

from .core import Signal, ToolFailure, ToolOutput, choice, integer, number

MAX_IIR_ORDER = 12
MAX_FIR_ORDER = 512


def _cutoff(kind: str, cutoff, fs: float):
    edges = np.atleast_1d(np.asarray(cutoff, dtype=np.float64))
    for edge in edges:
        if not 0 < float(edge) < fs / 2:
            raise ToolFailure("NYQUIST", "截止频率必须满足 0 < f < Nyquist")
    if kind in ("lowpass", "highpass"):
        if edges.size != 1:
            raise ToolFailure("CUTOFF", "低通/高通只接受一个截止频率")
        return float(edges[0])
    if edges.size != 2 or not float(edges[0]) < float(edges[1]):
        raise ToolFailure("CUTOFF", "带通/带阻需要递增的两个边界")
    return [float(edges[0]), float(edges[1])]


def _stable(sos: np.ndarray) -> np.ndarray:
    _zeros, poles, _gain = scipy_signal.sos2zpk(sos)
    if poles.size and float(np.max(np.abs(poles))) >= 1:
        raise ToolFailure("UNSTABLE", "设计得到的极点不在单位圆内")
    return sos


def design_iir(kind: str, family: str, order: int, cutoff, fs: float, ripple_db=1.0, stop_db=40.0) -> np.ndarray:
    """Prototype order is `order`. Bandpass and bandstop realize 2*order."""
    if order < 1 or order > MAX_IIR_ORDER:
        raise ToolFailure("ORDER", "IIR 阶数必须在 1..12")
    if ripple_db <= 0 or stop_db <= 0:
        raise ToolFailure("RIPPLE", "纹波和阻带衰减必须为正")
    wn = _cutoff(kind, cutoff, fs)
    try:
        if family == "butterworth":
            sos = scipy_signal.butter(order, wn, btype=kind, output="sos", fs=fs)
        elif family == "chebyshev1":
            sos = scipy_signal.cheby1(order, ripple_db, wn, btype=kind, output="sos", fs=fs)
        elif family == "chebyshev2":
            sos = scipy_signal.cheby2(order, stop_db, wn, btype=kind, output="sos", fs=fs)
        elif family == "elliptic":
            sos = scipy_signal.ellip(order, ripple_db, stop_db, wn, btype=kind, output="sos", fs=fs)
        else:
            raise ToolFailure("FAMILY", "本轮未开放该 IIR 设计方法")
    except ToolFailure:
        raise
    except ValueError as exc:
        raise ToolFailure("DESIGN", f"滤波器设计失败：{exc}") from exc
    return _stable(np.asarray(sos, dtype=np.float64))


def design_window_fir(kind: str, order: int, cutoff, fs: float, window_name: str, beta: float) -> np.ndarray:
    if order < 2 or order > MAX_FIR_ORDER:
        raise ToolFailure("ORDER", "FIR 阶数必须在 2..512")
    taps = order + 1
    if kind in ("highpass", "bandstop") and taps % 2 == 0:
        raise ToolFailure("ORDER", "高通和带阻窗函数 FIR 需要偶数阶，使抽头数为奇数")
    wn = _cutoff(kind, cutoff, fs)
    if window_name == "kaiser":
        window = ("kaiser", float(beta))
    elif window_name in ("hann", "hamming", "blackman"):
        window = window_name
    else:
        raise ToolFailure("WINDOW", "未实现的 FIR 窗")
    try:
        kernel = scipy_signal.firwin(
            taps,
            wn,
            window=window,
            pass_zero=kind in ("lowpass", "bandstop"),
            fs=fs,
        )
    except ValueError as exc:
        raise ToolFailure("DESIGN", f"FIR 设计失败：{exc}") from exc
    return np.asarray(kernel, dtype=np.float64)


def _zero_phase_limit(coefficient_length: int) -> int:
    return 3 * (max(int(coefficient_length), 2) - 1)


def apply_sos(sos: np.ndarray, values: np.ndarray, application: str) -> np.ndarray:
    if application == "zeroPhase":
        needed = _zero_phase_limit(2 * len(sos) + 1)
        if len(values) <= needed:
            raise ToolFailure("FILTER_LENGTH", f"零相位滤波至少需要 {needed + 1} 点")
        return scipy_signal.sosfiltfilt(sos, values, padtype="odd")
    return scipy_signal.sosfilt(sos, values)


def apply_fir(kernel: np.ndarray, values: np.ndarray, application: str) -> np.ndarray:
    if application == "zeroPhase":
        needed = _zero_phase_limit(len(kernel))
        if len(values) <= needed:
            raise ToolFailure("FILTER_LENGTH", f"零相位滤波至少需要 {needed + 1} 点")
        return scipy_signal.filtfilt(kernel, np.array([1.0]), values, padtype="odd")
    return scipy_signal.lfilter(kernel, np.array([1.0]), values)


def frequency_response(coefficients, fs: float, *, fir: bool, samples: int = 512):
    grid = np.linspace(0, fs / 2, samples, endpoint=False)
    if fir:
        _w, response = scipy_signal.freqz(coefficients, [1.0], worN=grid, fs=fs)
    else:
        _w, response = scipy_signal.sosfreqz(coefficients, worN=grid, fs=fs)
    magnitude = np.abs(response)
    phase = np.unwrap(np.angle(response))
    group = np.zeros_like(magnitude)
    if len(grid) > 2:
        group[1:-1] = -(phase[2:] - phase[:-2]) / (2 * np.pi * (grid[2:] - grid[:-2]) / fs)
        group[0] = group[1]
        group[-1] = group[-2]
    return grid, magnitude, phase, group


def _pack_response(grid, magnitude, phase, group) -> dict:
    step = max(1, len(grid) // 128)
    index = np.arange(0, len(grid), step)
    safe = np.maximum(magnitude[index], 1e-20)
    return {
        "f": [float(item) for item in grid[index]],
        "magnitude": [float(item) for item in magnitude[index]],
        "magnitudeDb": [float(item) for item in (20 * np.log10(safe))],
        "phaseDeg": [float(item) for item in np.degrees(phase[index])],
        "groupDelaySamples": [float(item) if np.isfinite(item) else None for item in group[index]],
    }


def notch_peak_ba(mode: str, center_hz: float, bandwidth_hz: float, fs: float):
    if not 0 < center_hz < fs / 2:
        raise ToolFailure("NYQUIST", "中心频率必须在 (0, Nyquist)")
    limit = 2 * min(center_hz, fs / 2 - center_hz)
    if not 0 < bandwidth_hz < limit:
        raise ToolFailure("BANDWIDTH", "带宽必须为正且小于两侧到 0/Nyquist 的距离")
    quality = center_hz / bandwidth_hz
    if mode == "notch":
        numerator, denominator = scipy_signal.iirnotch(center_hz, quality, fs=fs)
    elif mode == "peak":
        numerator, denominator = scipy_signal.iirpeak(center_hz, quality, fs=fs)
    else:
        raise ToolFailure("MODE", "mode 必须是 notch 或 peak")
    numerator = np.asarray(numerator, dtype=np.float64) / denominator[0]
    denominator = np.asarray(denominator, dtype=np.float64) / denominator[0]
    return numerator, denominator


def _as_sos(numerator, denominator):
    return scipy_signal.tf2sos(numerator, denominator)


def apply_filter(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(8)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "滤波不接受 NaN/Inf")
    response = choice(parameters, "response", ("lowpass", "highpass", "bandpass", "bandstop"), "lowpass")
    family = choice(parameters, "designFamily", ("butterworth", "chebyshev1", "chebyshev2", "elliptic", "window"), "butterworth")
    order = integer(parameters, "order", 4)
    application = choice(parameters, "application", ("causal", "zeroPhase"), "causal")
    if response in ("bandpass", "bandstop"):
        low = number(parameters, "cutoffLowHz", required=True)
        high = number(parameters, "cutoffHighHz", required=True)
        cutoff = [low, high]
    else:
        cutoff = number(parameters, "cutoffHz", required=True)
    if family == "window":
        window = choice(parameters, "window", ("hann", "hamming", "blackman", "kaiser"), "hamming")
        beta = number(parameters, "beta", 5)
        kernel = design_window_fir(response, order, cutoff, fs, window, beta)
        filtered = apply_fir(kernel, values, application)
        coefficients = kernel
        grid, magnitude, phase, group = frequency_response(kernel, fs, fir=True)
        fir = True
    else:
        ripple = number(parameters, "passbandRippleDb", 1)
        stop = number(parameters, "stopbandAttenuationDb", 40)
        window = None
        beta = None
        coefficients = design_iir(response, family, order, cutoff, fs, ripple, stop)
        filtered = apply_sos(coefficients, values, application)
        grid, magnitude, phase, group = frequency_response(coefficients, fs, fir=False)
        fir = False
    if application == "zeroPhase":
        magnitude = magnitude ** 2
        phase = np.zeros_like(phase)
        group = np.zeros_like(group)
    out = ToolOutput(algorithm_id="signal.filter", presentation="derived")
    name = str(parameters.get("outputName") or "").strip() or f"{signal.name}.{response}"
    out.derived.append({
        "values": filtered,
        "unit": signal.unit,
        "name": name,
        "sample_rate_hz": fs,
        "t0_seconds": signal.t0_seconds,
    })
    zeros, poles, _gain = (scipy_signal.tf2zpk(coefficients, [1.0]) if fir else scipy_signal.sos2zpk(coefficients))
    poles = np.asarray(poles)[np.abs(poles) > 1e-8]
    out.add_metric("order", order, "1")
    out.add_metric("sample_rate_hz", fs, "Hz")
    out.add_metric("pole_count", int(len(poles)), "1")
    out.add_metric("max_pole_radius", float(np.max(np.abs(poles))) if len(poles) else 0.0, "1")
    out.metrics["coefficients"] = np.asarray(coefficients).tolist()
    out.metrics["family"] = family
    out.metrics["frequency_response"] = _pack_response(grid, magnitude, phase, group)
    out.resolved = {
        "sample_rate_hz": fs,
        "response": response,
        "design_family": family,
        "prototype_order": order,
        "realized_order": int(len(poles)) if not fir else int(len(coefficients) - 1),
        "cutoff_hz": cutoff,
        "application": application,
        "window": window,
        "beta": beta,
        "zero_phase_squares_magnitude": application == "zeroPhase",
        "finite_zero_count": int(np.count_nonzero(np.isfinite(zeros))),
    }
    return out


def apply_notch(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(8)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "滤波不接受 NaN/Inf")
    mode = choice(parameters, "mode", ("notch", "peak"), "notch")
    center = number(parameters, "centerFrequencyHz", required=True)
    bandwidth = number(parameters, "bandwidthHz", center / 20)
    application = choice(parameters, "application", ("causal", "zeroPhase"), "causal")
    numerator, denominator = notch_peak_ba(mode, center, bandwidth, fs)
    sos = _as_sos(numerator, denominator)
    filtered = apply_sos(sos, values, application)
    _grid, response = scipy_signal.freqz(numerator, denominator, worN=[center], fs=fs)
    center_gain = float(np.abs(response[0]))
    out = ToolOutput(algorithm_id="signal.notch", presentation="derived")
    out.derived.append({
        "values": filtered, "unit": signal.unit, "name": f"{signal.name}.{mode}",
        "sample_rate_hz": fs, "t0_seconds": signal.t0_seconds,
    })
    out.add_metric("center_frequency_hz", center, "Hz")
    out.add_metric("bandwidth_hz", bandwidth, "Hz")
    out.add_metric("q", center / bandwidth, "1")
    out.add_metric("center_gain", center_gain if application == "causal" else center_gain ** 2, "1")
    out.metrics["b"] = numerator.tolist()
    out.metrics["a"] = denominator.tolist()
    out.resolved = {
        "sample_rate_hz": fs,
        "center_frequency_hz": center,
        "bandwidth_hz": bandwidth,
        "q": center / bandwidth,
        "application": application,
        "mode": mode,
    }
    return out
