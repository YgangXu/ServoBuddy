"""Correlation, delay and similarity."""

from __future__ import annotations

import numpy as np

from .core import Signal, ToolFailure, ToolOutput, choice, integer, number


def _prepare(signal: Signal, remove_mean: bool) -> np.ndarray:
    values = signal.values.astype(np.float64)
    if np.any(~np.isfinite(values)):
        raise ToolFailure("NONFINITE", "相关分析不接受 NaN/Inf")
    if remove_mean:
        values = values - np.mean(values)
    return values


def correlate(x: np.ndarray, y: np.ndarray, max_lag: int, normalization: str) -> tuple[np.ndarray, np.ndarray]:
    n = len(x)
    if len(y) != n:
        raise ToolFailure("SYNC", "相关的两路信号长度必须相同")
    if max_lag < 0 or max_lag > n - 1:
        raise ToolFailure("LAG", "最大滞后必须在 0..N-1")
    lags = np.arange(-max_lag, max_lag + 1)
    full = np.correlate(x, y, mode="full")
    center = n - 1
    # np.correlate(x, y)[k] = sum_n x[n+k] conj(y[n]) with the full alignment.
    # Spec Rxy[k] = sum x[n] y[n-k]. That is correlate(x, y) at lag k.
    sliced = full[center - max_lag:center + max_lag + 1]
    if normalization == "none":
        scale = 1
    elif normalization == "biased":
        scale = n
    elif normalization == "unbiased":
        scale = n - np.abs(lags)
    elif normalization == "coeff":
        denom = np.sqrt(np.sum(x ** 2) * np.sum(y ** 2))
        if denom == 0:
            raise ToolFailure("DEGENERATE", "信号能量为 0，无法系数归一化")
        scale = denom
    else:
        raise ToolFailure("PARAM_ENUM", "未知归一化")
    return lags.astype(float), sliced / scale


def auto_correlation(signal: Signal, parameters: dict) -> ToolOutput:
    values = _prepare(signal, bool(parameters.get("removeMean", True)))
    max_lag = integer(parameters, "maxLagSamples", len(values) - 1)
    normalization = choice(parameters, "normalization", ("coeff", "biased", "unbiased", "none"), "coeff")
    lags, corr = correlate(values, values, max_lag, normalization)
    return _corr_output("relate.auto", signal, lags, corr, normalization)


def cross_correlation(reference: Signal, target: Signal, parameters: dict) -> ToolOutput:
    fs = reference.require_uniform()
    if abs(fs - target.require_uniform()) / fs > 1e-6 or len(reference.values) != len(target.values):
        raise ToolFailure("SYNC", "互相关要求同步等长信号")
    x = _prepare(reference, bool(parameters.get("removeMean", True)))
    y = _prepare(target, bool(parameters.get("removeMean", True)))
    max_lag = integer(parameters, "maxLagSamples", len(x) - 1)
    if "maxLagSeconds" in parameters and parameters.get("maxLagSeconds") not in (None, ""):
        max_lag = min(len(x) - 1, int(round(number(parameters, "maxLagSeconds") * fs)))
    normalization = choice(parameters, "normalization", ("coeff", "biased", "unbiased", "none"), "coeff")
    lags, corr = correlate(x, y, max_lag, normalization)
    out = _corr_output("relate.cross", reference, lags, corr, normalization, fs)
    return out


def delay(reference: Signal, target: Signal, parameters: dict) -> ToolOutput:
    fs = reference.require_uniform()
    params = dict(parameters)
    params.setdefault("maxLagSeconds", (len(reference.values) / fs) * 0.1)
    params["normalization"] = "coeff"
    corr = cross_correlation(reference, target, params)
    out = ToolOutput(algorithm_id="relate.delay", presentation="metrics")
    out.bins = corr.bins
    out.series_columns = corr.series_columns
    out.series_kind = "waveform"
    for entry in corr.metric_entries:
        out.metric_entries.append(entry)
        out.metrics[entry["name"]] = entry["value"]
    math_lag = float(out.metrics.get("peak_lag_seconds") or 0)
    # Rxy[k] = sum x[n] y[n-k] peaks at a negative lag when y arrives later.
    # The reported delay is positive when the target arrives after the reference.
    out.add_metric("delay_seconds", -math_lag, "s")
    out.add_metric("delay_samples", -float(out.metrics.get("best_lag_samples") or 0), "1")
    peak = out.metrics.get("correlation_peak") or 0
    out.add_metric("confidence", abs(peak), "1")
    if abs(peak) < 0.1:
        out.warn("LOW_CONFIDENCE", "时延估计置信度低于 0.1")
    return out


def similarity(reference: Signal, other: Signal, parameters: dict) -> ToolOutput:
    if len(reference.values) != len(other.values):
        raise ToolFailure("SYNC", "相似性比较要求已对齐的等长信号")
    x = reference.values.astype(np.float64)
    y = other.values.astype(np.float64)
    mask = np.isfinite(x) & np.isfinite(y)
    if np.count_nonzero(mask) < 2:
        raise ToolFailure("TOO_SHORT", "有效配对样本不足")
    x, y = x[mask], y[mask]
    if bool(parameters.get("removeMean", False)):
        x = x - np.mean(x)
        y = y - np.mean(y)
    error = x - y
    mae = float(np.mean(np.abs(error)))
    mse = float(np.mean(error ** 2))
    rmse = float(np.sqrt(mse))
    x0, y0 = x - np.mean(x), y - np.mean(y)
    denom = np.sqrt(np.sum(x0 ** 2) * np.sum(y0 ** 2))
    pearson = float(np.sum(x0 * y0) / denom) if denom else None
    out = ToolOutput(algorithm_id="relate.similarity", presentation="metrics")
    unit = reference.unit or "1"
    out.add_metric("mae", mae, unit)
    out.add_metric("rmse", rmse, unit)
    out.add_metric("pearson_r", pearson, "1")
    out.add_metric("valid_samples", int(mask.sum()) if hasattr(mask, "sum") else len(x), "1")
    out.bins = [[float(index), float(error[index])] for index in range(min(len(error), 4096))]
    out.series_kind = "waveform"
    out.series_columns = ["index", "error"]
    return out


def _corr_output(algorithm, signal, lags, corr, normalization, fs=None) -> ToolOutput:
    rate = fs or signal.require_uniform()
    out = ToolOutput(algorithm_id=algorithm, presentation="waveform", series_kind="waveform")
    out.series_columns = ["lag_samples", "correlation"]
    out.series_units = ["1", "1"]
    out.bins = [[float(lags[i]), float(corr[i])] for i in range(len(lags))]
    peak = int(np.argmax(np.abs(corr)))
    out.add_metric("best_lag_samples", float(lags[peak]), "1")
    out.add_metric("peak_lag_seconds", float(lags[peak] / rate), "s")
    out.add_metric("correlation_peak", float(corr[peak]), "1")
    out.add_metric("best_lag_s", float(lags[peak] / rate), "s")
    out.metrics["normalization"] = normalization
    return out
