"""FFT, Welch, FRF, coherence, THD and spectral peak measurements."""

from __future__ import annotations

import numpy as np

from .core import Signal, ToolFailure, ToolOutput, choice, integer, number


MAX_TRANSFORM = 1_048_576


def window_values(name: str, length: int) -> np.ndarray:
    if length < 2:
        raise ToolFailure("WINDOW", "窗长至少为 2")
    n = np.arange(length)
    if name == "hann":
        return 0.5 - 0.5 * np.cos(2 * np.pi * n / length)
    if name == "hamming":
        return 0.54 - 0.46 * np.cos(2 * np.pi * n / (length - 1))
    if name == "blackman":
        return (
            0.42
            - 0.5 * np.cos(2 * np.pi * n / (length - 1))
            + 0.08 * np.cos(4 * np.pi * n / (length - 1))
        )
    if name == "rectangular":
        return np.ones(length)
    if name == "kaiser":
        return np.kaiser(length, 5.0)
    raise ToolFailure("WINDOW", f"未实现的窗函数 {name}")


def _detrend(values: np.ndarray, mode: str) -> np.ndarray:
    if mode == "none":
        return values
    if mode == "constant":
        return values - np.nanmean(values)
    if mode == "linear":
        index = np.arange(len(values), dtype=np.float64)
        mask = np.isfinite(values)
        if np.count_nonzero(mask) < 2:
            raise ToolFailure("TOO_SHORT", "线性去趋势至少需要 2 个有效点")
        slope, intercept = np.polyfit(index[mask], values[mask], 1)
        return values - (slope * index + intercept)
    raise ToolFailure("PARAM_ENUM", "detrend 必须是 none/constant/linear")


def _rfft_grid(nfft: int, fs: float, single: bool):
    freqs = np.fft.rfftfreq(nfft, d=1.0 / fs) if single else np.fft.fftfreq(nfft, d=1.0 / fs)
    return freqs


def fft_spectrum(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(2)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "FFT 不接受 NaN/Inf，请先处理缺失点")
    window_name = choice(parameters, "window", ("hann", "hamming", "blackman", "rectangular"), "hann")
    remove_mean = bool(parameters.get("removeMean", True))
    detrend = choice(parameters, "detrend", ("none", "constant", "linear"), "none")
    if remove_mean and detrend == "constant":
        detrend = "none"
    n = len(values)
    nfft = integer(parameters, "nfft", default=int(2 ** np.ceil(np.log2(max(n, 2)))))
    if nfft < n:
        raise ToolFailure("NFFT", "nfft 不得小于样本数，零填充不能代替被截掉的样本")
    if nfft > MAX_TRANSFORM:
        raise ToolFailure("NFFT", f"nfft 不得超过 {MAX_TRANSFORM}")
    sided = choice(parameters, "spectrum", ("singleSided", "doubleSided"), "singleSided")
    scale = choice(parameters, "scale", ("peakAmplitude", "rmsTone", "powerPerBin"), "peakAmplitude")
    series = values.copy()
    if remove_mean:
        series = series - np.mean(series)
    series = _detrend(series, detrend)
    window = window_values(window_name, n)
    coherent = float(np.sum(window))
    if coherent == 0:
        raise ToolFailure("WINDOW", "窗函数增益为 0")
    spectrum = np.fft.rfft(series * window, n=nfft) if sided == "singleSided" else np.fft.fft(series * window, n=nfft)
    amplitude = np.abs(spectrum) / coherent
    freqs = np.fft.rfftfreq(nfft, d=1.0 / fs) if sided == "singleSided" else np.fft.fftfreq(nfft, d=1.0 / fs)
    if sided == "singleSided":
        amplitude[1:-1 if nfft % 2 == 0 else None] *= 2
    phase = np.angle(spectrum)
    peak = float(np.max(amplitude)) if amplitude.size else 0.0
    phase_valid = amplitude >= peak * 1e-8
    phase = np.where(phase_valid, phase, np.nan)
    rms_tone = amplitude / np.sqrt(2)
    power = rms_tone ** 2
    shown = {"peakAmplitude": amplitude, "rmsTone": rms_tone, "powerPerBin": power}[scale]
    out = ToolOutput(algorithm_id="spectral.fft", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "amplitude", "psd", "asd", "phase_rad"]
    enbw = fs * float(np.sum(window ** 2)) / coherent ** 2
    psd = power / enbw
    asd = np.sqrt(np.maximum(psd, 0))
    out.series_units = ["Hz", signal.unit or "1", f"{signal.unit or '1'}²/Hz", f"{signal.unit or '1'}/√Hz", "rad"]
    out.bins = [
        [float(freqs[i]), float(shown[i]), float(psd[i]), float(asd[i]), None if not np.isfinite(phase[i]) else float(phase[i])]
        for i in range(len(freqs))
    ]
    peak_index = int(np.argmax(amplitude[1:])) + 1 if len(amplitude) > 1 else 0
    out.add_metric("dominant_frequency_hz", float(freqs[peak_index]), "Hz")
    out.add_metric("dominant_amplitude", float(shown[peak_index]), signal.unit or "1")
    out.add_metric("dominant_peak_amplitude", float(amplitude[peak_index]), signal.unit or "1")
    out.add_metric("frequency_resolution_hz", float(fs / nfft), "Hz")
    out.add_metric("enbw_hz", enbw, "Hz")
    out.add_metric("window_coherent_gain", coherent, "1")
    out.add_metric("nfft", nfft, "1")
    out.metrics["scale"] = scale
    out.resolved = {
        "sample_rate_hz": fs,
        "nfft": nfft,
        "window": window_name,
        "spectrum": sided,
        "scale": scale,
        "remove_mean": remove_mean,
        "detrend": detrend,
        "coherent_gain": coherent,
        "sample_count": n,
    }
    return out


def _welch_segments(values: np.ndarray, segment: int, overlap_ratio: float):
    hop = max(1, int(round(segment * (1 - overlap_ratio))))
    if hop >= segment:
        hop = segment - 1 if segment > 1 else 1
    starts = list(range(0, len(values) - segment + 1, hop))
    if not starts:
        raise ToolFailure("SEGMENT", "段长大于数据长度")
    return hop, starts


def welch_psd(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(8)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "PSD 不接受 NaN/Inf")
    method = choice(parameters, "method", ("welch", "periodogram"), "welch")
    window_name = choice(parameters, "window", ("hann", "hamming", "blackman", "rectangular"), "hamming")
    n = len(values)
    auto = min(n, max(256, n // 4))
    segment = integer(parameters, "segmentLength", default=auto if method == "welch" else n)
    if method == "periodogram":
        segment = n
    if segment < 8:
        raise ToolFailure("SEGMENT", "段长至少为 8")
    if segment > n:
        raise ToolFailure("SEGMENT", "段长不能超过样本数")
    overlap = number(parameters, "overlapRatio", 0.5)
    if not 0 <= overlap < 1:
        raise ToolFailure("OVERLAP", "重叠率必须在 [0, 1)")
    nfft = integer(parameters, "nfft", default=max(256, int(2 ** np.ceil(np.log2(segment)))))
    if nfft < segment:
        raise ToolFailure("NFFT", "nfft 不得小于段长")
    if nfft > MAX_TRANSFORM:
        raise ToolFailure("NFFT", f"nfft 不得超过 {MAX_TRANSFORM}")
    detrend = choice(parameters, "detrend", ("none", "constant", "linear"), "constant")
    output = choice(parameters, "output", ("PSD", "powerSpectrum"), "PSD")
    window = window_values(window_name, segment)
    scale = fs * float(np.sum(window ** 2))
    coherent = float(np.sum(window))
    enbw = fs * float(np.sum(window ** 2)) / coherent ** 2
    hop, starts = _welch_segments(values, segment, 0 if method == "periodogram" else overlap)
    acc = None
    for start in starts:
        frame = _detrend(values[start:start + segment], detrend)
        spec = np.fft.rfft(frame * window, n=nfft)
        power = (np.abs(spec) ** 2) / scale
        if nfft % 2 == 0:
            power[1:-1] *= 2
        else:
            power[1:] *= 2
        acc = power if acc is None else acc + power
    psd = acc / len(starts)
    psd = np.maximum(psd, 0)
    freqs = np.fft.rfftfreq(nfft, d=1.0 / fs)
    df = float(freqs[1] - freqs[0]) if len(freqs) > 1 else fs / nfft
    integrate = getattr(np, "trapezoid", None) or np.trapz
    integrated = float(integrate(psd, freqs))
    power_spectrum = psd * enbw
    shown = psd if output == "PSD" else power_spectrum
    out = ToolOutput(algorithm_id="spectral.psd", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "amplitude", "psd", "asd", "phase_rad"]
    out.series_units = ["Hz", signal.unit or "1", f"{signal.unit or '1'}²/Hz", f"{signal.unit or '1'}/√Hz", "rad"]
    asd = np.sqrt(psd)
    out.bins = [
        [float(freqs[i]), float(np.sqrt(power_spectrum[i])), float(psd[i]), float(asd[i]), 0.0]
        for i in range(len(freqs))
    ]
    out.add_metric("segment_count", len(starts), "1")
    out.add_metric("segment_length", segment, "1")
    out.add_metric("overlap_samples", int(round(segment * overlap)) if method == "welch" else 0, "1")
    out.add_metric("enbw_hz", enbw, "Hz")
    out.add_metric("integrated_mean_square", integrated, f"{signal.unit or '1'}²")
    out.add_metric("frequency_resolution_hz", df, "Hz")
    out.metrics["psd"] = psd
    out.metrics["frequencies_hz"] = freqs
    out.metrics["output"] = output
    out.metrics["shown_peak"] = float(np.max(shown))
    out.resolved = {
        "sample_rate_hz": fs,
        "nfft": nfft,
        "segment_length": segment,
        "overlap_ratio": overlap if method == "welch" else 0,
        "window": window_name,
        "detrend": detrend,
        "method": method,
        "output": output,
        "sample_count": n,
    }
    return out


def _asd_output(freqs, psd, unit: str, source: str, source_id) -> ToolOutput:
    psd = np.maximum(np.asarray(psd, dtype=np.float64), 0)
    asd = np.sqrt(psd)
    density = unit if unit.endswith("/√Hz") else f"{unit}/√Hz"
    power_unit = unit[:-4] + "²/Hz" if unit.endswith("/√Hz") else f"{unit}²/Hz"
    out = ToolOutput(algorithm_id="spectral.asd", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "asd", "psd"]
    out.series_units = ["Hz", density, power_unit]
    out.bins = [[float(freqs[i]), float(asd[i]), float(psd[i])] for i in range(len(freqs))]
    out.add_metric("source", source, None)
    if source_id:
        out.add_metric("source_result_id", str(source_id), None)
    out.resolved = {"source": source, "source_result_id": source_id, "bin_count": int(len(freqs))}
    return out


def asd_from_psd(signal: Signal, parameters: dict) -> ToolOutput:
    freqs = parameters.get("psdFrequenciesHz")
    values = parameters.get("psdValues")
    if isinstance(freqs, (list, tuple)) and isinstance(values, (list, tuple)):
        if len(freqs) != len(values) or len(freqs) < 2:
            raise ToolFailure("PSD_SOURCE", "PSD 结果的频率和功率数组长度必须一致且至少 2 点")
        frequency = np.asarray(freqs, dtype=np.float64)
        power = np.asarray(values, dtype=np.float64)
        if np.any(~np.isfinite(frequency)) or np.any(~np.isfinite(power)) or np.any(np.diff(frequency) <= 0):
            raise ToolFailure("PSD_SOURCE", "PSD 频率必须有限且严格递增，功率必须有限")
        unit = str(parameters.get("psdUnit") or signal.unit or "1")
        out = _asd_output(frequency, power, unit, "psd_result", parameters.get("sourceResultId"))
        out.add_metric("asd_at_first_bin", float(out.bins[0][1]), out.series_units[1])
        return out
    psd = welch_psd(signal, {**parameters, "method": "welch", "output": "PSD"})
    frequencies = np.array([row[0] for row in psd.bins], dtype=np.float64)
    power = np.array([row[2] for row in psd.bins], dtype=np.float64)
    unit = signal.unit or "1"
    out = _asd_output(frequencies, power, unit, "time_shortcut", None)
    out.warn("ASD_TIME_SHORTCUT", "未提供 PSD 结果，已由当前时域通道重新估计 Welch PSD 后再开方")
    out.add_metric("integrated_mean_square", psd.metrics.get("integrated_mean_square"), f"{unit}²")
    out.resolved = {**psd.resolved, "source": "time_shortcut"}
    return out


def _cross_spectra(x: np.ndarray, y: np.ndarray, fs: float, parameters: dict):
    n = len(x)
    segment = integer(parameters, "segmentLength", default=min(n, max(256, n // 4)))
    overlap = number(parameters, "overlapRatio", 0.5)
    nfft = integer(parameters, "nfft", default=max(256, int(2 ** np.ceil(np.log2(segment)))))
    if nfft > MAX_TRANSFORM:
        raise ToolFailure("NFFT", f"nfft 不得超过 {MAX_TRANSFORM}")
    window = window_values(choice(parameters, "window", ("hann", "hamming", "blackman", "rectangular"), "hamming"), segment)
    detrend = choice(parameters, "detrend", ("none", "constant", "linear"), "constant")
    scale = fs * float(np.sum(window ** 2))
    hop, starts = _welch_segments(x, segment, overlap)
    pxx = pyy = pxy = None
    for start in starts:
        fx = np.fft.rfft(_detrend(x[start:start + segment], detrend) * window, n=nfft)
        fy = np.fft.rfft(_detrend(y[start:start + segment], detrend) * window, n=nfft)
        xx = (np.abs(fx) ** 2) / scale
        yy = (np.abs(fy) ** 2) / scale
        xy = np.conj(fx) * fy / scale
        if nfft % 2 == 0:
            xx[1:-1] *= 2
            yy[1:-1] *= 2
            xy[1:-1] *= 2
        else:
            xx[1:] *= 2
            yy[1:] *= 2
            xy[1:] *= 2
        pxx = xx if pxx is None else pxx + xx
        pyy = yy if pyy is None else pyy + yy
        pxy = xy if pxy is None else pxy + xy
    count = len(starts)
    freqs = np.fft.rfftfreq(nfft, d=1.0 / fs)
    return freqs, pxx / count, pyy / count, pxy / count


def cross_spectrum(x: Signal, y: Signal, parameters: dict) -> ToolOutput:
    fs = _pair_fs(x, y)
    xv, yv = _pair_values(x, y)
    freqs, pxx, pyy, pxy = _cross_spectra(xv, yv, fs, parameters)
    out = ToolOutput(algorithm_id="spectral.csd", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "magnitude", "phase_rad"]
    out.series_units = ["Hz", "1", "rad"]
    out.bins = [
        [float(freqs[i]), float(np.abs(pxy[i])), float(np.angle(pxy[i]))]
        for i in range(len(freqs))
    ]
    out.add_metric("frequency_resolution_hz", float(freqs[1] - freqs[0]) if len(freqs) > 1 else 0, "Hz")
    return out


def frf(x: Signal, y: Signal, parameters: dict) -> ToolOutput:
    fs = _pair_fs(x, y)
    xv, yv = _pair_values(x, y)
    estimator = choice(parameters, "estimator", ("H1", "H2"), "H1")
    freqs, pxx, pyy, pxy = _cross_spectra(xv, yv, fs, parameters)
    if estimator == "H1":
        gain = np.divide(pxy, pxx, out=np.full_like(pxy, np.nan, dtype=np.complex128), where=np.abs(pxx) > 1e-18)
    else:
        gain = np.divide(pyy, np.conj(pxy), out=np.full_like(pxy, np.nan, dtype=np.complex128), where=np.abs(pxy) > 1e-18)
    magnitude = np.abs(gain)
    phase = np.angle(gain)
    db = 20 * np.log10(np.maximum(magnitude, 1e-20))
    coherence = np.divide(np.abs(pxy) ** 2, pxx * pyy, out=np.zeros_like(magnitude), where=(pxx * pyy) > 1e-30)
    coherence = np.clip(coherence, 0, 1)
    out = ToolOutput(algorithm_id="spectral.frf", presentation="response", series_kind="bode")
    out.bins = [
        [float(freqs[i]), float(db[i]) if np.isfinite(db[i]) else None, float(np.degrees(phase[i])) if np.isfinite(phase[i]) else None,
         float(np.real(gain[i])) if np.isfinite(gain[i]) else None, float(np.imag(gain[i])) if np.isfinite(gain[i]) else None]
        for i in range(len(freqs))
    ]
    out.series_columns = ["frequency_hz", "magnitude_db", "phase_deg", "real", "imag"]
    out.add_metric("estimator", estimator, None)
    out.add_metric("frequency_resolution_hz", float(freqs[1] - freqs[0]) if len(freqs) > 1 else 0, "Hz")
    out.resolved = {
        "sample_rate_hz": fs,
        "estimator": estimator,
        "nfft": int(parameters.get("nfft") or len(freqs) and (len(freqs) - 1) * 2),
        "input": x.name,
        "output": y.name,
    }
    out.metrics["coherence"] = coherence
    valid = np.isfinite(magnitude)
    if np.any(valid):
        out.add_metric("mean_coherence", float(np.nanmean(coherence)), "1")
    return out


def coherence(x: Signal, y: Signal, parameters: dict) -> ToolOutput:
    fs = _pair_fs(x, y)
    xv, yv = _pair_values(x, y)
    freqs, pxx, pyy, pxy = _cross_spectra(xv, yv, fs, parameters)
    denom = pxx * pyy
    value = np.divide(np.abs(pxy) ** 2, denom, out=np.full(len(freqs), np.nan), where=denom > 1e-30)
    value = np.clip(value, 0, 1)
    out = ToolOutput(algorithm_id="spectral.coherence", presentation="fft", series_kind="spectrum")
    out.series_columns = ["frequency_hz", "coherence"]
    out.series_units = ["Hz", "1"]
    out.bins = [[float(freqs[i]), None if not np.isfinite(value[i]) else float(value[i])] for i in range(len(freqs))]
    finite = value[np.isfinite(value)]
    out.add_metric("mean_coherence", float(np.mean(finite)) if finite.size else None, "1")
    out.warn("COHERENCE_NOT_CAUSAL", "相干函数不是因果关系")
    return out


def thd(signal: Signal, parameters: dict) -> ToolOutput:
    fs = signal.require_uniform()
    values = signal.require_real_finite(16)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "THD 不接受 NaN/Inf")
    if bool(parameters.get("removeMean", True)):
        values = values - np.mean(values)
    window = window_values("hann", len(values))
    nfft = int(2 ** np.ceil(np.log2(len(values))))
    spec = np.fft.rfft(values * window, n=nfft)
    freqs = np.fft.rfftfreq(nfft, d=1.0 / fs)
    amplitude = np.abs(spec) / np.sum(window)
    amplitude[1:-1] *= 2
    rms = amplitude / np.sqrt(2)
    df = fs / nfft
    mode = choice(parameters, "fundamentalMode", ("manual", "auto"), "auto")
    if mode == "manual":
        f0 = number(parameters, "fundamentalHz", required=True)
    else:
        search = rms.copy()
        search[0] = 0
        f0 = float(freqs[int(np.argmax(search))])
    harmonics = integer(parameters, "harmonicCount", 5)
    if not 2 <= harmonics <= 20:
        raise ToolFailure("HARMONICS", "谐波数必须在 2..20")
    bandwidth = number(parameters, "searchBandwidthHz", 2 * df)
    rows = []
    out = ToolOutput(algorithm_id="spectral.thd", presentation="metrics")
    counted = 0
    for order in range(1, harmonics + 1):
        target = order * f0
        if target >= fs / 2:
            out.warn("HARMONIC_NYQUIST", f"{order} 次谐波超过 Nyquist，未计入")
            break
        band = np.where(np.abs(freqs - target) <= bandwidth)[0]
        if band.size == 0:
            continue
        local = band[int(np.argmax(rms[band]))]
        rows.append({"order": order, "frequencyHz": float(freqs[local]), "rmsAmplitude": float(rms[local])})
        counted += 1
    if not rows:
        raise ToolFailure("FUNDAMENTAL", "未找到基波")
    fundamental = rows[0]["rmsAmplitude"]
    if fundamental <= 0:
        raise ToolFailure("FUNDAMENTAL", "基波幅值为 0")
    extra = np.sqrt(sum(row["rmsAmplitude"] ** 2 for row in rows[1:]))
    out.tables = rows
    out.add_metric("fundamental_hz", rows[0]["frequencyHz"], "Hz")
    out.add_metric("fundamental_rms", fundamental, signal.unit or "1")
    ratio = float(extra / fundamental)
    out.add_metric("thd_percent", float(100 * ratio), "%")
    out.add_metric("thd_db", float(20 * np.log10(ratio)) if ratio > 0 else None, "dB")
    out.add_metric("valid_harmonic_count", counted - 1, "1")
    out.resolved = {"sample_rate_hz": fs, "nfft": nfft, "fundamental_hz": rows[0]["frequencyHz"], "window": "hann"}
    return out


def spectral_peaks(signal: Signal, parameters: dict) -> ToolOutput:
    source = choice(parameters, "source", ("spectrum", "psd"), "spectrum")
    measured = fft_spectrum(signal, {}) if source == "spectrum" else welch_psd(signal, {})
    freqs = np.array([row[0] for row in measured.bins], dtype=np.float64)
    level = np.array([row[1] if source == "spectrum" else row[2] for row in measured.bins], dtype=np.float64)
    max_peaks = integer(parameters, "maxPeaks", 10)
    min_prom_db = number(parameters, "minProminenceDb", 3)
    min_distance = number(parameters, "minPeakDistanceHz", 0)
    ceiling = float(np.max(level)) if level.size else 0.0
    peaks = []
    for index in range(1, len(level) - 1):
        if not (level[index] > level[index - 1] and level[index] >= level[index + 1]):
            continue
        if ceiling <= 0 or level[index] < ceiling * 1e-4:
            continue
        left = index - 1
        while left > 0 and level[left] <= level[index]:
            left -= 1
        right = index + 1
        while right < len(level) - 1 and level[right] <= level[index]:
            right += 1
        baseline = max(float(np.min(level[left:index + 1])), float(np.min(level[index:right + 1])), ceiling * 1e-12)
        if level[index] <= 0:
            continue
        prom = 20 * np.log10(level[index] / baseline) if source == "spectrum" else 10 * np.log10(level[index] / baseline)
        if prom < min_prom_db:
            continue
        peaks.append({"frequencyHz": float(freqs[index]), "amplitude": float(level[index]), "prominenceDb": float(prom)})
    peaks.sort(key=lambda item: item["prominenceDb"], reverse=True)
    kept = []
    for peak in peaks:
        if all(abs(peak["frequencyHz"] - other["frequencyHz"]) >= min_distance for other in kept):
            kept.append(peak)
    peaks = kept
    if max_peaks:
        peaks = peaks[:max_peaks]
    peaks.sort(key=lambda item: item["frequencyHz"])
    out = ToolOutput(algorithm_id="spectral.peaks", presentation="metrics")
    out.tables = peaks
    out.add_metric("peak_count", len(peaks), "1")
    if peaks:
        out.add_metric("dominant_frequency_hz", peaks[0]["frequencyHz"] if source == "psd" else max(peaks, key=lambda item: item["amplitude"])["frequencyHz"], "Hz")
    return out


def _pair_fs(x: Signal, y: Signal) -> float:
    fx, fy = x.require_uniform(), y.require_uniform()
    if abs(fx - fy) / fx > 1e-6 or len(x.values) != len(y.values):
        raise ToolFailure("SYNC", "两路信号必须等长且采样率一致")
    return fx


def _pair_values(x: Signal, y: Signal):
    if np.any(~np.isfinite(x.values)) or np.any(~np.isfinite(y.values)):
        raise ToolFailure("NONFINITE", "频响类算法不接受 NaN/Inf")
    return x.values, y.values
