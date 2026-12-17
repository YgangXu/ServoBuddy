"""Dispatch V1.5 algorithm ids. Planned tools are absent on purpose."""

from __future__ import annotations

import numpy as np

from .core import Signal, ToolFailure, ToolOutput
from .filters import apply_filter, apply_notch
from .relate import auto_correlation, cross_correlation, delay, similarity
from .spectral import (
    asd_from_psd,
    coherence,
    cross_spectrum,
    fft_spectrum,
    frf,
    spectral_peaks,
    thd,
    welch_psd,
)
from .time_domain import (
    align,
    derivative,
    detrend,
    integrate,
    interpolate,
    moving_stats,
    peaks,
    resample,
    smooth,
    statistics,
    step_response,
)
from .waveform_tools import (
    envelope,
    expression,
    features,
    histogram,
    hilbert_if,
    pulse,
    rpm,
    stft_tool,
    trend,
    tsa,
    units,
    validate_model,
    wavelet_denoise,
    window_op,
    wvd,
    cwt,
    kurtosis,
    combine,
    changepoint,
)

PLANNED = {
    "system.tf": "传递函数辨识",
    "system.ss": "状态空间辨识",
    "system.poly": "多项式模型辨识",
    "system.stability": "控制系统稳定性分析",
    "mech.order": "阶次跟踪",
    "mech.modal": "模态分析",
    "mech.rainflow": "雨流计数",
}

READY = {
    "time.waveform": lambda signals, params: _waveform(signals[0]),
    "time.statistics": lambda signals, params: statistics(signals[0], params),
    "time.peaks": lambda signals, params: peaks(signals[0], params),
    "time.step": lambda signals, params: step_response(signals[0], params),
    "time.pulse": lambda signals, params: pulse(signals[0], params),
    "time.moving": lambda signals, params: moving_stats(signals[0], params),
    "signal.filter": lambda signals, params: apply_filter(signals[0], params),
    "signal.notch": lambda signals, params: apply_notch(signals[0], params),
    "signal.smooth": lambda signals, params: smooth(signals[0], params),
    "signal.detrend": lambda signals, params: detrend(signals[0], params),
    "signal.denoise": lambda signals, params: wavelet_denoise(signals[0], params),
    "signal.resample": lambda signals, params: resample(signals[0], params),
    "signal.interpolate": lambda signals, params: interpolate(signals[0], params),
    "signal.derivative": lambda signals, params: derivative(signals[0], params),
    "signal.integrate": lambda signals, params: integrate(signals[0], params),
    "signal.align": lambda signals, params: _two(align, signals, params),
    "spectral.fft": lambda signals, params: fft_spectrum(signals[0], params),
    "spectral.psd": lambda signals, params: welch_psd(signals[0], params),
    "spectral.asd": lambda signals, params: asd_from_psd(signals[0], params),
    "spectral.csd": lambda signals, params: _two(cross_spectrum, signals, params),
    "spectral.frf": lambda signals, params: _two(frf, signals, params),
    "spectral.coherence": lambda signals, params: _two(coherence, signals, params),
    "spectral.thd": lambda signals, params: thd(signals[0], params),
    "spectral.peaks": lambda signals, params: spectral_peaks(signals[0], params),
    "timefreq.stft": lambda signals, params: stft_tool(signals[0], params),
    "timefreq.cwt": lambda signals, params: cwt(signals[0], params),
    "timefreq.wvd": lambda signals, params: wvd(signals[0], params),
    "timefreq.kurtosis": lambda signals, params: kurtosis(signals[0], params),
    "timefreq.instant": lambda signals, params: hilbert_if(signals[0], params),
    "relate.auto": lambda signals, params: auto_correlation(signals[0], params),
    "relate.cross": lambda signals, params: _two(cross_correlation, signals, params),
    "relate.delay": lambda signals, params: _two(delay, signals, params),
    "relate.similarity": lambda signals, params: _two(similarity, signals, params),
    "system.validate": lambda signals, params: validate_model(signals, params),
    "mech.envelope": lambda signals, params: envelope(signals[0], params),
    "mech.rpm": lambda signals, params: rpm(signals[0], params),
    "mech.tsa": lambda signals, params: tsa(signals, params),
    "stats.histogram": lambda signals, params: histogram(signals[0], params),
    "stats.features": lambda signals, params: features(signals[0], params),
    "stats.changepoint": lambda signals, params: changepoint(signals[0], params),
    "stats.trend": lambda signals, params: trend(signals[0], params),
    "math.expression": lambda signals, params: expression(signals, params),
    "math.combine": lambda signals, params: combine(signals, params),
    "math.units": lambda signals, params: units(signals[0], params),
    "math.window": lambda signals, params: window_op(signals[0], params),
}


def execute(algorithm_id: str, signals: list[Signal], parameters: dict | None = None) -> dict:
    parameters = parameters or {}
    if algorithm_id in PLANNED:
        raise ToolFailure("PLANNED", f"{PLANNED[algorithm_id]} 本轮暂缓，不能运行")
    if algorithm_id not in READY:
        raise ToolFailure("TOOL_NOT_FOUND", f"未注册算法 {algorithm_id}")
    if not signals:
        raise ToolFailure("INPUT_MISSING", "没有输入信号")
    result = READY[algorithm_id](signals, parameters)
    if not isinstance(result, ToolOutput):
        raise ToolFailure("INTERNAL", "算法没有返回 ToolOutput")
    return result.as_dict()


def _two(function, signals, parameters):
    if len(signals) < 2:
        raise ToolFailure("SECOND_CHANNEL", "该工具需要两路信号：先选主通道，再 Ctrl/⌘ 选择第二通道")
    return function(signals[0], signals[1], parameters)


def _waveform(signal: Signal) -> ToolOutput:
    out = ToolOutput(algorithm_id="time.waveform", presentation="metrics")
    finite = signal.values[np.isfinite(signal.values)] if signal.values.size else signal.values
    out.add_metric("valid_samples", int(np.isfinite(signal.values).sum()), "1")
    out.add_metric("sample_rate_hz", signal.sample_rate_hz, "Hz")
    if finite.size:
        out.add_metric("minimum", float(np.min(finite)), signal.unit or "1")
        out.add_metric("maximum", float(np.max(finite)), signal.unit or "1")
    out.warn("DISPLAY_ONLY", "时域波形只在数据观察画布绘制，不生成派生信号")
    return out
