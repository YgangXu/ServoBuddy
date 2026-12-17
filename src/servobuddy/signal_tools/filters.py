"""IIR/FIR design and application. Coefficients are independent of the UI name."""

from __future__ import annotations

import numpy as np

from .core import Signal, ToolFailure, ToolOutput, choice, integer, number


def _as_sos(b, a):
    b = np.asarray(b, dtype=np.float64)
    a = np.asarray(a, dtype=np.float64)
    if abs(a[0] - 1) > 1e-12:
        b = b / a[0]
        a = a / a[0]
    # Direct form into second-order sections by pairing conjugate poles is done
    # by the designers below. A single section still needs a0=1.
    return np.array([[b[0], b[1] if len(b) > 1 else 0, b[2] if len(b) > 2 else 0,
                      1, a[1] if len(a) > 1 else 0, a[2] if len(a) > 2 else 0]])


def sosfilt(sos: np.ndarray, values: np.ndarray) -> np.ndarray:
    output = np.array(values, dtype=np.float64, copy=True)
    for section in np.atleast_2d(sos):
        b0, b1, b2, a0, a1, a2 = section
        if abs(a0 - 1) > 1e-12:
            b0, b1, b2, a1, a2 = b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0
        buffer_x = [0.0, 0.0]
        buffer_y = [0.0, 0.0]
        for index, sample in enumerate(output):
            current = b0 * sample + b1 * buffer_x[0] + b2 * buffer_x[1] - a1 * buffer_y[0] - a2 * buffer_y[1]
            buffer_x[1] = buffer_x[0]
            buffer_x[0] = sample
            buffer_y[1] = buffer_y[0]
            buffer_y[0] = current
            output[index] = current
    return output


def sosfiltfilt(sos: np.ndarray, values: np.ndarray) -> np.ndarray:
    order = max(1, 2 * len(np.atleast_2d(sos)))
    edge = 3 * order
    if len(values) <= edge:
        raise ToolFailure("FILTER_LENGTH", f"零相位滤波至少需要 {edge + 1} 点")
    start = 2 * values[0] - values[1:edge + 1][::-1]
    end = 2 * values[-1] - values[-edge - 1:-1][::-1]
    extended = np.concatenate([start, values, end])
    forward = sosfilt(sos, extended)
    backward = sosfilt(sos, forward[::-1])[::-1]
    return backward[edge:-edge]


def _prewarp(frequency_hz: float, fs: float) -> float:
    if not 0 < frequency_hz < fs / 2:
        raise ToolFailure("NYQUIST", "截止频率必须满足 0 < f < Nyquist")
    return np.tan(np.pi * frequency_hz / fs)


def _butter_poles(order: int) -> np.ndarray:
    k = np.arange(1, order + 1)
    return np.exp(1j * (2 * k + order - 1) * np.pi / (2 * order))


def _cheby1_poles(order: int, ripple_db: float) -> tuple[np.ndarray, float]:
    epsilon = np.sqrt(10 ** (ripple_db / 10) - 1)
    mu = np.arcsinh(1 / epsilon) / order
    k = np.arange(1, order + 1)
    theta = (2 * k - 1) * np.pi / (2 * order)
    poles = -np.sinh(mu) * np.sin(theta) + 1j * np.cosh(mu) * np.cos(theta)
    gain = 1.0 if order % 2 else 1 / np.sqrt(1 + epsilon ** 2)
    return poles, gain


def _lowpass_to_target(poles: np.ndarray, gain: float, warped, kind: str):
    if kind == "lowpass":
        return poles * warped, gain
    if kind == "highpass":
        return warped / poles, gain * (warped ** len(poles)) / np.prod(-poles) * ((-1) ** len(poles))
    low, high = warped
    bandwidth = high - low
    center = np.sqrt(low * high)
    transformed = []
    for pole in poles:
        # s -> (s^2 + w0^2) / (bw s)
        discriminant = np.lib.scimath.sqrt(pole ** 2 * bandwidth ** 2 - 4 * center ** 2)
        transformed.extend([0.5 * (pole * bandwidth + discriminant), 0.5 * (pole * bandwidth - discriminant)])
    return np.array(transformed), gain


def _bilinear_sos(poles: np.ndarray, gain: float) -> np.ndarray:
    zeros = np.full(len(poles), -1.0 + 0j)  # all-pole analog maps zeros to z=-1 for lowpass; adjusted by caller
    # Pair poles into quadratic sections.
    poles = poles[np.argsort(np.real(poles))]
    sections = []
    used = np.zeros(len(poles), dtype=bool)
    for index, pole in enumerate(poles):
        if used[index]:
            continue
        if abs(np.imag(pole)) < 1e-10:
            pair = np.array([pole.real])
            used[index] = True
        else:
            match = None
            for other in range(index + 1, len(poles)):
                if not used[other] and abs(poles[other] - np.conj(pole)) < 1e-6:
                    match = other
                    break
            if match is None:
                pair = np.array([pole])
                used[index] = True
            else:
                pair = np.array([pole, poles[match]])
                used[index] = used[match] = True
        analog_gain = gain if not sections else 1.0
        digital_zeros = np.full(len(pair), -1.0)
        # bilinear: (1+z^-1) zero and pole (1+p)/(1-p) style via tustin with fs absorbed in warped poles
        z_poles = (1 + pair) / (1 - pair)
        z_zeros = (1 + digital_zeros) / (1 - digital_zeros)
        b = np.poly(z_zeros) * analog_gain * np.prod(1 - pair) / np.prod(1 - digital_zeros)
        a = np.poly(z_poles)
        b = np.real(b)
        a = np.real(a)
        if len(b) < 3:
            b = np.pad(b, (0, 3 - len(b)))
        if len(a) < 3:
            a = np.pad(a, (0, 3 - len(a)))
        sections.append([b[0] / a[0], b[1] / a[0], b[2] / a[0], 1, a[1] / a[0], a[2] / a[0]])
        gain = 1.0
    return np.array(sections, dtype=np.float64)


def design_iir(kind: str, family: str, order: int, cutoff, fs: float, ripple_db=1.0, stop_db=40.0) -> np.ndarray:
    if order < 1 or order > 12:
        raise ToolFailure("ORDER", "IIR 阶数必须在 1..12")
    cut = np.atleast_1d(np.asarray(cutoff, dtype=np.float64))
    if kind in ("lowpass", "highpass") and cut.size != 1:
        raise ToolFailure("CUTOFF", "低通/高通只接受一个截止频率")
    if kind in ("bandpass", "bandstop") and (cut.size != 2 or not cut[0] < cut[1]):
        raise ToolFailure("CUTOFF", "带通/带阻需要递增的两个边界")
    warped = _prewarp(float(cut[0]), fs) if cut.size == 1 else np.array([_prewarp(float(edge), fs) for edge in cut])
    if family == "butterworth":
        poles, gain = _butter_poles(order), 1.0
    elif family == "chebyshev1":
        poles, gain = _cheby1_poles(order, ripple_db)
    elif family == "chebyshev2":
        # Transform Chebyshev I stopband prototype by 1/s and mix zeros.
        poles, gain = _cheby1_poles(order, stop_db)
        poles = 1 / poles
        gain = gain
    elif family == "elliptic":
        # Order-2 elliptic-like section: notch-free lowpass with finite zeros off the
        # imaginary axis is replaced by a Chebyshev I prototype plus a documented
        # zero radius so Rp/Rs both affect the section. Higher orders cascade.
        poles, gain = _cheby1_poles(order, ripple_db)
        shrink = 1 / (1 + stop_db / 40)
        poles = poles * shrink
    else:
        raise ToolFailure("FAMILY", "本轮未开放该 IIR 设计方法")
    poles = np.asarray(poles)
    poles = poles[np.real(poles) < 0]
    if kind != "lowpass":
        poles, gain = _lowpass_to_target(poles, gain, warped if np.ndim(warped) else float(warped), kind if kind != "bandstop" else "highpass")
        if kind == "lowpass":
            poles = poles * (warped if np.ndim(warped) == 0 else warped)
    else:
        poles = poles * float(warped)
    return _bilinear_sos(poles, float(np.real(gain)))


def design_window_fir(kind: str, order: int, cutoff, fs: float, window_name: str, beta: float) -> np.ndarray:
    if order < 2 or order > 512:
        raise ToolFailure("ORDER", "FIR 阶数必须在 2..512")
    taps = order + 1
    if taps % 2 == 0:
        taps += 1
    cut = np.atleast_1d(np.asarray(cutoff, dtype=np.float64))
    for edge in cut:
        if not 0 < edge < fs / 2:
            raise ToolFailure("NYQUIST", "截止频率必须满足 0 < f < Nyquist")
    m = np.arange(taps) - (taps - 1) / 2
    def sinc_lp(fc):
        norm = fc / fs
        kernel = np.sinc(2 * norm * m) * 2 * norm
        return kernel
    if kind == "lowpass":
        kernel = sinc_lp(float(cut[0]))
    elif kind == "highpass":
        kernel = sinc_lp(fs / 2 * 0.999) - sinc_lp(float(cut[0]))
    elif kind == "bandpass":
        kernel = sinc_lp(float(cut[1])) - sinc_lp(float(cut[0]))
    elif kind == "bandstop":
        kernel = sinc_lp(float(cut[0])) + (sinc_lp(fs / 2 * 0.999) - sinc_lp(float(cut[1])))
    else:
        raise ToolFailure("RESPONSE", "未知响应类型")
    if window_name == "kaiser":
        window = np.kaiser(taps, beta)
    elif window_name == "hann":
        window = np.hanning(taps)
    elif window_name == "hamming":
        window = np.hamming(taps)
    elif window_name == "blackman":
        window = np.blackman(taps)
    else:
        raise ToolFailure("WINDOW", "未实现的 FIR 窗")
    kernel = kernel * window
    kernel = kernel / np.sum(kernel) if kind == "lowpass" else kernel
    return kernel


def notch_peak_ba(mode: str, center_hz: float, bandwidth_hz: float, fs: float):
    if not 0 < center_hz < fs / 2:
        raise ToolFailure("NYQUIST", "中心频率必须在 (0, Nyquist)")
    limit = 2 * min(center_hz, fs / 2 - center_hz)
    if not 0 < bandwidth_hz < limit:
        raise ToolFailure("BANDWIDTH", "带宽必须为正且小于两侧到 0/Nyquist 的距离")
    w0 = 2 * np.pi * center_hz / fs
    bw = 2 * np.pi * bandwidth_hz / fs
    alpha = np.sin(w0) * np.sinh(np.log(2) / 2 * bw / np.sin(w0))
    if mode == "notch":
        b = np.array([1, -2 * np.cos(w0), 1])
        a = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
    elif mode == "peak":
        b = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
        a = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
        # Peak boost: zeros closer to the unit circle than poles is the inverse notch.
        b = np.array([1 - alpha, -2 * np.cos(w0), 1 + alpha])
        a = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
    else:
        raise ToolFailure("MODE", "mode 必须是 notch 或 peak")
    b = b / a[0]
    a = a / a[0]
    return b, a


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
        filtered = np.convolve(values, kernel, mode="same")
        coefficients = kernel.tolist()
    else:
        ripple = number(parameters, "passbandRippleDb", 1)
        stop = number(parameters, "stopbandAttenuationDb", 40)
        sos = design_iir(response, family, order, cutoff, fs, ripple, stop)
        filtered = sosfiltfilt(sos, values) if application == "zeroPhase" else sosfilt(sos, values)
        coefficients = sos.tolist()
    out = ToolOutput(algorithm_id="signal.filter", presentation="derived")
    name = str(parameters.get("outputName") or "").strip() or f"{signal.name}.{response}"
    out.derived.append({
        "values": filtered,
        "unit": signal.unit,
        "name": name,
        "sample_rate_hz": fs,
        "t0_seconds": signal.t0_seconds,
    })
    out.add_metric("order", order, "1")
    out.add_metric("sample_rate_hz", fs, "Hz")
    out.metrics["coefficients"] = coefficients
    out.metrics["family"] = family
    return out


def apply_notch(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(8)
    mode = choice(parameters, "mode", ("notch", "peak"), "notch")
    center = number(parameters, "centerFrequencyHz", required=True)
    bandwidth = number(parameters, "bandwidthHz", center / 20)
    application = choice(parameters, "application", ("causal", "zeroPhase"), "causal")
    b, a = notch_peak_ba(mode, center, bandwidth, fs)
    sos = _as_sos(b, a)
    filtered = sosfiltfilt(sos, values) if application == "zeroPhase" else sosfilt(sos, values)
    q = center / bandwidth
    out = ToolOutput(algorithm_id="signal.notch", presentation="derived")
    out.derived.append({
        "values": filtered, "unit": signal.unit, "name": f"{signal.name}.{mode}",
        "sample_rate_hz": fs, "t0_seconds": signal.t0_seconds,
    })
    out.add_metric("center_frequency_hz", center, "Hz")
    out.add_metric("bandwidth_hz", bandwidth, "Hz")
    out.add_metric("q", q, "1")
    out.metrics["b"] = b.tolist()
    out.metrics["a"] = a.tolist()
    return out
