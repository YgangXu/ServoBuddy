"""Application tool contract, Dataset inspection and immutable result storage."""

import json
import sqlite3
from math import fsum, sqrt
from contextlib import closing
from dataclasses import dataclass
from threading import BoundedSemaphore
from uuid import uuid4

from .dataset import _dataset_label, utc_now
from .dataset_query import StoreDatasetQuery
from .display import display_frame
from . import signal_processing as dsp
from . import transforms
from .response_analysis import response
from .signal_analysis import (
    AnalysisError, IMPLEMENTATION_VERSION, MAX_FFT, MAX_SAMPLES, VERSION,
    correlation, normalize_quality_policy, spectrum, statistics, valid_value,
)
from .spectral_analysis import SPECTRAL_VERSION, stft

TOOLS = ("statistics", "fft", "stft", "compare", "correlation", "transient", "transform", "response", "scatter")
ALIGNMENTS = ("offset", "time")
WORKFLOW_VERSION = "a5-workflow/1"
MAX_WORKFLOW_STEPS = 8
_STEP_KEYS = ("operation", "parameters", "output_name", "comparison", "alignment")
_ANALYSIS_KEYS = (
    "tool", "view", "open_loop", "variance_mode", "comparison", "alignment", "max_lag", "normalization", "scaling", "hop",
    "initial", "final", "reference_samples", "low_pct", "high_pct", "settling_band_pct",
    "nfft", "window", "remove_dc", "method", "segment_length", "overlap", "detrend",
    "zero_pad", "bands", "peak_count", "peak_min_relative_height",
)


def _pick(body, keys):
    return {key: body[key] for key in keys if key in body}


@dataclass(frozen=True)
class Selection:
    dataset_id: str
    channel_id: str
    first: int
    manifest_hash: str

    @classmethod
    def parse(cls, value):
        if not isinstance(value, dict):
            raise ValueError("Dataset selection must be an object")
        keys = ("dataset_id", "channel_id", "manifest_hash")
        if any(not isinstance(value.get(key), str) or len(value[key]) > 64 for key in keys):
            raise ValueError("Dataset ID, Channel ID and Manifest Hash are required")
        first = value.get("first", value.get("from_sample_index"))
        if type(first) is not int or not 0 <= first < 2**53:
            raise ValueError("First sample must be a nonnegative safe integer")
        return cls(value["dataset_id"], value["channel_id"], first, value["manifest_hash"])


def normalize_analysis_request(request):
    """Accept legacy `tool` bodies and §11.1.0 `analysis_type` bodies."""
    if not isinstance(request, dict):
        raise ValueError("Analysis request must be an object")
    body = dict(request)
    if "analysis_type" in body and "tool" not in body:
        body["tool"] = body["analysis_type"]
    if "dataset_ref" in body and "input" not in body:
        ref = body["dataset_ref"]
        if not isinstance(ref, dict):
            raise ValueError("dataset_ref must be an object")
        channel_ids = body.get("channel_ids")
        if not isinstance(channel_ids, list) or not channel_ids or not isinstance(channel_ids[0], str):
            raise ValueError("channel_ids must contain at least one channel id")
        body["input"] = {
            "dataset_id": ref.get("id"),
            "manifest_hash": ref.get("manifest_hash"),
            "channel_id": channel_ids[0],
            "first": body.get("from_sample_index", 0),
        }
    if "sample_count" in body and "count" not in body:
        body["count"] = body["sample_count"]
    parameters = body.get("parameters") if isinstance(body.get("parameters"), dict) else {}
    for key in ("variance_mode", *_SPECTRAL_KEYS):
        if key in parameters and key not in body:
            body[key] = parameters[key]
    return body


_SPECTRAL_KEYS = (
    "nfft", "window", "remove_dc", "method", "segment_length", "overlap", "detrend",
    "zero_pad", "bands", "peak_count", "peak_min_relative_height",
)


def _contiguous(samples, quality_policy):
    if any(not valid_value(value, quality, quality_policy) for value, quality in samples):
        raise AnalysisError("ANALYSIS_NONCONTIGUOUS",
                            "This analysis requires a contiguous window of valid samples")
    return [float(value) for value, _ in samples]


def _error_metrics(reference, comparison, quality_policy):
    errors = [b - a for (a, aq), (b, bq) in zip(reference, comparison, strict=True)
              if valid_value(a, aq, quality_policy) and valid_value(b, bq, quality_policy)]
    if not errors:
        return {"mean_error": None, "rmse": None, "max_abs_error": None, "error_pairs": 0}
    return {
        "error_definition": "comparison - reference, paired by alignment",
        "mean_error": fsum(errors) / len(errors),
        "rmse": sqrt(fsum(value * value for value in errors) / len(errors)),
        "max_abs_error": max(abs(value) for value in errors),
        "error_pairs": len(errors),
    }


def _tool_options(tool, body):
    if tool == "statistics":
        variance_mode = body.get("variance_mode")
        if variance_mode not in ("population", "sample"):
            raise ValueError("statistics requires variance_mode 'population' or 'sample'")
        return {"variance_mode": variance_mode}
    if tool == "scatter":
        return {}
    if tool == "response":
        size = body.get("segment_length", 256)
        window = body.get("window", "hann")
        flag = body.get("open_loop", False)
        if type(size) is not int or type(flag) is not bool or not isinstance(window, str):
            raise ValueError("Invalid frequency response parameters")
        return {"segment_length": size, "window": window, "open_loop": flag,
                "view": "nyquist" if body.get("view") == "nyquist" else "bode"}
    if tool == "fft":
        options = _spectral_options(body)
        if body.get("view") == "psd":
            options["view"] = "psd"
        return options
    if tool == "stft":
        options = {"window": body.get("window", "hann"), "segment_length": body.get("segment_length"),
                   "hop": body.get("hop"), "zero_pad": body.get("zero_pad", False),
                   "detrend_mode": body.get("detrend", "constant"),
                   "scaling": body.get("scaling", "amplitude")}
        if body.get("nfft") is not None:
            options["nfft"] = body["nfft"]
        if type(options["zero_pad"]) is not bool:
            raise ValueError("zero_pad must be a boolean")
        return options
    if tool == "correlation":
        max_lag = body.get("max_lag")
        if type(max_lag) is not int:
            raise ValueError("correlation requires integer max_lag")
        return {"max_lag": max_lag, "normalization": body.get("normalization", "coefficient")}
    if tool == "compare":
        max_lag = body.get("max_lag")
        if max_lag is not None and type(max_lag) is not int:
            raise ValueError("max_lag must be an integer")
        return {"max_lag": max_lag}
    if tool == "transient":
        allowed = ("initial", "final", "reference_samples", "low_pct", "high_pct", "settling_band_pct")
        options = {key: body[key] for key in allowed if body.get(key) is not None}
        for key, value in options.items():
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                raise ValueError(f"{key} must be a number")
        return options
    operation, parameters = body.get("operation"), body.get("parameters", {})
    if operation not in transforms.OPERATIONS:
        raise ValueError(f"operation must be one of {', '.join(transforms.OPERATIONS)}")
    try:
        transforms.check_parameters(operation, parameters)
    except AnalysisError as exc:
        raise ValueError(str(exc)) from exc
    output_name = body.get("output_name")
    if output_name is not None and (not isinstance(output_name, str) or not 1 <= len(output_name) <= 64):
        raise ValueError("output_name must be 1..64 characters")
    options = {"operation": operation, "parameters": parameters}
    if output_name:
        options["output_name"] = output_name
    return options


def _spectral_options(body):
    nfft, window = body.get("nfft"), body.get("window")
    if type(nfft) is not int or nfft > MAX_FFT or not isinstance(window, str):
        raise ValueError("Invalid FFT parameters")
    remove_dc, detrend_mode = body.get("remove_dc"), body.get("detrend")
    if remove_dc is None and detrend_mode is None:
        raise ValueError("FFT requires remove_dc or detrend")
    if remove_dc is not None and type(remove_dc) is not bool:
        raise ValueError("remove_dc must be a boolean")
    zero_pad = body.get("zero_pad", False)
    if type(zero_pad) is not bool:
        raise ValueError("zero_pad must be a boolean")
    options = {"nfft": nfft, "window": window, "zero_pad": zero_pad,
               "method": body.get("method", "periodogram")}
    if remove_dc is not None:
        options["remove_dc"] = remove_dc
    if detrend_mode is not None:
        options["detrend_mode"] = detrend_mode
    for key in ("segment_length", "overlap", "bands", "peak_count", "peak_min_relative_height"):
        if key in body:
            options[key] = body[key]
    return options


class AnalysisWorkbench:
    def __init__(self, store, query=None):
        self.store = store
        self.query = query or StoreDatasetQuery(store)
        self.database = store.workspace / "analysis.sqlite"
        self.capacity = BoundedSemaphore(1)
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS analysis_runs (
                       id TEXT PRIMARY KEY, task_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
                       snapshot TEXT NOT NULL, summary TEXT, series TEXT
                   )"""
            )
            connection.execute(
                """UPDATE analysis_runs SET status='failed', summary=?
                   WHERE status='running'""", (json.dumps({"error": "Interrupted analysis"}),),
            )

    def inspect(self, dataset_id):
        replay = self.store.open_replay(dataset_id)
        manifest = replay.manifest
        time_base = manifest["time_base"]
        period = time_base["period_ns"]
        return {
            "dataset_id": dataset_id, "status": "complete",
            "manifest_hash": manifest["manifest_hash"]["value"],
            "source": manifest["source"], "channels": manifest["channels"],
            "integrity": manifest["integrity"], "time_base": time_base,
            "rate_hz": manifest["sampling"]["rate_hz"], "first": replay.first, "end": replay.end,
            "start_time_ns": time_base["t0_ns"] + replay.first * period,
            "end_time_ns": time_base["t0_ns"] + (replay.end - 1) * period,
            "duration_ns": (replay.end - replay.first) * period,
            "created_at": manifest["created_at"], "finalized_at": manifest["finalized_at"],
            "label": _dataset_label(manifest["created_at"], manifest.get("finalized_at")),
            "synchronization": "Shared clock and sample indices; channel counts and layout verified",
        }

    def _read(self, selection, count, quality_policy):
        window = self.query.read_window(
            dataset_id=selection.dataset_id,
            channel_id=selection.channel_id,
            from_sample_index=selection.first,
            sample_count=count,
            expected_manifest_hash=selection.manifest_hash,
            quality_policy=quality_policy,
        )
        signal = window.signal
        # Rows for display_frame: (index, time_ns, ((value, quality),))
        rows = []
        for offset, pair in enumerate(window.samples):
            index = signal.from_sample_index + offset
            time_ns = signal.time_base["t0_ns"] + index * signal.time_base["period_ns"]
            rows.append((index, time_ns, (pair,)))
        source = {
            "dataset_id": signal.source_dataset_id,
            "channel_id": signal.channel_id,
            "manifest_hash": signal.source_manifest_hash,
            "first": signal.from_sample_index,
            "count": signal.sample_count,
            "channel_name": signal.channel_name,
            "unit": signal.unit,
            "dtype": signal.dtype,
            "rate_hz": signal.sampling_rate_hz,
            "time_base": signal.time_base,
            "time_start_ns": signal.time_start_ns,
            "time_end_ns": signal.time_end_ns,
            "signal_id": signal.signal_id,
            "quality_policy": signal.quality_policy,
        }
        return source, rows, window.samples

    def _snapshot(self, request):
        body = normalize_analysis_request(request)
        tool, count = body.get("tool"), body.get("count")
        if tool == "v15":
            return self._snapshot_v15(body, count)
        if tool not in TOOLS or type(count) is not int or not 1 <= count <= MAX_SAMPLES:
            raise ValueError(f"Choose a supported tool ({', '.join(TOOLS)}) and a sample count from 1 to 32768")
        primary = Selection.parse(body.get("input"))
        needs_second = tool in ("compare", "response", "scatter") or (tool == "transform" and body.get("operation") in transforms.BINARY)
        allows_second = needs_second or tool == "correlation"
        secondary = None
        if allows_second and body.get("comparison") is not None:
            secondary = Selection.parse(body["comparison"])
        elif needs_second:
            raise ValueError(f"{tool} requires a comparison signal")
        if tool in ("response", "scatter") and (
            primary.dataset_id != secondary.dataset_id or primary.first != secondary.first
            or primary.channel_id == secondary.channel_id
        ):
            raise ValueError("请选择同一数据集同一区间的两个不同通道")
        quality_policy = normalize_quality_policy(body.get("quality_policy"))
        options = _tool_options(tool, body)
        if secondary is not None:
            alignment = body.get("alignment", "offset")
            if alignment not in ALIGNMENTS:
                raise ValueError("alignment must be 'offset' or 'time'")
            options["alignment"] = alignment
        resource_limits = body.get("resource_limits")
        if resource_limits is not None and not isinstance(resource_limits, dict):
            raise ValueError("resource_limits must be an object")
        return tool, count, primary, secondary, options, quality_policy, resource_limits or {}

    def _execute_v15(self, options, sources, pair_sets, quality_policy, result_id=None, task_id=None, correlation_id=None):
        from .signal_tools.persist import execute_v15
        return execute_v15(self, options, sources, pair_sets, quality_policy, result_id, task_id, correlation_id)

    def _snapshot_v15(self, body, count):
        algorithm = body.get("algorithm")
        if not isinstance(algorithm, str) or not algorithm:
            raise ValueError("v15 request requires algorithm")
        if type(count) is not int or not 1 <= count <= MAX_SAMPLES:
            raise ValueError(f"sample count must be an integer from 1 to {MAX_SAMPLES}")
        primary = Selection.parse(body.get("input"))
        parameters = body.get("parameters") if isinstance(body.get("parameters"), dict) else {}
        channel_ids = body.get("channel_ids") if isinstance(body.get("channel_ids"), list) else []
        secondary = None
        if body.get("comparison") is not None:
            secondary = Selection.parse(body["comparison"])
        elif len(channel_ids) > 1:
            secondary = Selection(primary.dataset_id, str(channel_ids[1]), primary.first, primary.manifest_hash)
        quality_policy = normalize_quality_policy(body.get("quality_policy"))
        options = {
            "algorithm": algorithm,
            "v15_parameters": parameters,
            "channel_ids": [str(item) for item in channel_ids if isinstance(item, str)],
        }
        return "v15", count, primary, secondary, options, quality_policy, {}

    def run(self, request, *, result_id=None, task_id=None, correlation_id=None):
        tool, count, primary, secondary, options, quality_policy, resource_limits = self._snapshot(request)
        if not self.capacity.acquire(blocking=False):
            raise AnalysisError("ANALYSIS_BUSY", "Another analysis is running")
        try:
            source, rows, pairs = self._read(primary, count, quality_policy)
            sources = [source]
            comparison_pairs = None
            comparisons = None
            if secondary:
                if options.get("alignment") == "time":
                    secondary = self._time_aligned(source, secondary, count)
                other, comparisons, comparison_pairs = self._read(secondary, count, quality_policy)
                if source["time_base"]["period_ns"] != other["time_base"]["period_ns"]:
                    raise AnalysisError("ANALYSIS_RATE_MISMATCH", "Comparison requires matching sample periods")
                sources.append(other)
            if tool == "v15":
                pair_sets = [pairs]
                if comparison_pairs is not None:
                    pair_sets.append(comparison_pairs)
                known = {item["channel_id"] for item in sources}
                for channel_id in options.get("channel_ids") or []:
                    if channel_id in known:
                        continue
                    selection = Selection(primary.dataset_id, channel_id, primary.first, primary.manifest_hash)
                    extra, _, extra_pairs = self._read(selection, count, quality_policy)
                    sources.append(extra)
                    pair_sets.append(extra_pairs)
                    known.add(channel_id)
                return self._execute_v15(
                    options, sources, pair_sets, quality_policy, result_id, task_id, correlation_id,
                )
            return self._execute(
                tool, options, sources, rows, pairs, comparisons, comparison_pairs,
                quality_policy, resource_limits, result_id, task_id, correlation_id,
            )
        finally:
            self.capacity.release()

    def _time_aligned(self, source, secondary, count):
        info = self.inspect(secondary.dataset_id)
        period = info["time_base"]["period_ns"]
        if period != source["time_base"]["period_ns"]:
            raise AnalysisError("ANALYSIS_RATE_MISMATCH", "Time alignment requires matching sample periods")
        offset = source["time_start_ns"] - info["time_base"]["t0_ns"]
        if offset % period:
            raise AnalysisError("ANALYSIS_ALIGNMENT_UNSUPPORTED",
                                "Sample grids are offset by a fraction of a period; resample explicitly first")
        first = offset // period
        if first < info["first"] or first + count > info["end"]:
            raise AnalysisError("ANALYSIS_ALIGNMENT_UNSUPPORTED",
                                "Comparison Dataset does not cover the selected time interval")
        return Selection(secondary.dataset_id, secondary.channel_id, first, secondary.manifest_hash)

    def _execute(
        self, tool, options, sources, rows, pairs, comparisons, comparison_pairs,
        quality_policy, resource_limits, result_id=None, task_id=None, correlation_id=None,
    ):
        result_id = result_id or str(uuid4())
        task_id = task_id or str(uuid4())
        correlation_id = correlation_id or str(uuid4())
        limits = {
            "max_samples_per_selection": MAX_SAMPLES,
            "max_nfft": MAX_FFT,
            **resource_limits,
        }
        snapshot = {
            "analysis_type": tool,
            "tool": tool,
            "parameters": options,
            "sources": sources,
            "signal_refs": [
                {
                    "signal_id": item["signal_id"],
                    "source_dataset_id": item["dataset_id"],
                    "source_manifest_hash": item["manifest_hash"],
                    "channel_id": item["channel_id"],
                    "from_sample_index": item["first"],
                    "sample_count": item["count"],
                    "time_base": item["time_base"],
                    "sampling_rate_hz": item["rate_hz"],
                    "unit": item["unit"],
                    "dtype": item["dtype"],
                    "quality_policy": item["quality_policy"],
                }
                for item in sources
            ],
            "schema_version": 2,
            "parameter_schema_version": 2,
            "algorithm_version": VERSION,
            "implementation_version": IMPLEMENTATION_VERSION,
            "quality_policy": quality_policy,
            "resource_limits": limits,
            "correlation_id": correlation_id,
            "started_at": utc_now(),
        }
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("INSERT INTO analysis_runs VALUES (?, ?, 'running', ?, NULL, NULL)",
                               (result_id, task_id, json.dumps(snapshot)))
        try:
            source = sources[0]
            unit = source["unit"]
            metrics = statistics(
                pairs, variance_mode=options.get("variance_mode", "population"),
                quality_policy=quality_policy, unit=unit,
            )
            metrics_list = list(metrics.get("metrics") or []) if tool == "statistics" else []
            panels = [self._preview(result_id, source, rows)]
            bins = None
            warnings = []
            limitations = []
            units = {key: unit for key in (
                "mean", "median", "rms", "peak", "peak_to_peak", "standard_deviation",
                "minimum", "maximum",
            )}
            units.update(variance=f"{unit}²" if unit else None, skewness=None, kurtosis_excess=None,
                         crest_factor=None)
            units.update(rate_hz="Hz", variance_population=units["variance"], variance_sample=units["variance"],
                         thd_ratio="1", crest_factor="1", pearson_r="1")
            dt = source["time_base"]["period_ns"] / 1e9

            if tool == "fft":
                spectral, bins = spectrum(pairs, source["rate_hz"], quality_policy=quality_policy, **{k: v for k, v in options.items() if k != "view"})
                metrics.update(spectral)
                limitations.append("Peak and harmonic frequencies are bin estimates; no interpolation.")
                if spectral["zero_padded"]:
                    limitations.append("Zero-padding only densifies the frequency grid; true resolution is "
                                       f"{spectral['true_resolution_hz']:.6g} Hz.")
                if spectral["unused_tail_samples"]:
                    warnings.append(f"Welch left {spectral['unused_tail_samples']} tail samples unused.")
                units.update(dominant_frequency_hz="Hz", dominant_amplitude=unit,
                             frequency_resolution_hz="Hz", true_resolution_hz="Hz", enbw_hz="Hz",
                             thd_ratio="1", snr_db="dB", sinad_db="dB", noise_rms=unit,
                             signal_power=f"{unit}²" if unit else None,
                             noise_floor_psd=f"{unit}²/Hz" if unit else None,
                             total_psd_power=f"{unit}²" if unit else None)
                metrics["series_columns"] = ["frequency_hz", "amplitude", "psd", "asd", "phase_rad"]
                metrics["series_units"] = [
                    "Hz", unit, f"{unit}²/Hz" if unit else None, f"{unit}/√Hz" if unit else None, "rad",
                ]
            elif tool == "stft":
                spectral, bins = stft(pairs, source["rate_hz"], quality_policy=quality_policy, **options)
                metrics.update(spectral)
                units.update(frequency_resolution_hz="Hz", true_resolution_hz="Hz", time_resolution_s="s")
                metrics["series_columns"] = ["time_s", "values"]
                metrics["series_units"] = ["s", unit if spectral["scaling"] == "amplitude"
                                           else (f"{unit}²/Hz" if unit else None)]
                if spectral["unused_tail_samples"]:
                    warnings.append(f"STFT left {spectral['unused_tail_samples']} tail samples unused.")
            elif tool in ("response", "scatter"):
                panels.append(self._preview(result_id, sources[1], comparisons))
                if tool == "scatter":
                    bins = [[x, y] for (x, qx), (y, qy) in zip(pairs, comparison_pairs, strict=True)
                            if valid_value(x, qx, quality_policy) and valid_value(y, qy, quality_policy)]
                    metrics.update(correlation(pairs, comparison_pairs, quality_policy))
                    metrics.update(series_columns=["x", "y"], series_units=[unit, sources[1]["unit"]],
                                   paired_samples=len(bins))
                else:
                    left = _contiguous(pairs, quality_policy)
                    right = _contiguous(comparison_pairs, quality_policy)
                    result, bins = response(left, right, source["rate_hz"],
                                            **_pick(options, ("segment_length", "window", "open_loop")))
                    metrics.update(result)
                    units.update(frequency_resolution_hz="Hz", gain_crossover_hz="Hz",
                                 phase_margin_deg="°", gain_margin_db="dB",
                                 min_frequency_hz="Hz", max_frequency_hz="Hz")
                    limitations.append("H1 估计，50% 重叠，仅显示有效激励频点。裕度仅为首个下降交点估计。")
                    if result["segments"] == 1:
                        warnings.append("单段数据不能验证相干性，未估计裕度。")
                    elif options["open_loop"] and result["gain_margin_db"] is None:
                        warnings.append("未测得有效的 −180° 交点，增益裕度未知。")
            elif tool == "correlation":
                left = _contiguous(pairs, quality_policy)
                right = _contiguous(comparison_pairs, quality_policy) if comparison_pairs is not None else left
                result, series = dsp.cross_correlation(left, right, options["max_lag"], options["normalization"])
                metrics.update(result)
                metrics["mode"] = "cross" if comparison_pairs is not None else "auto"
                metrics["best_lag_s"] = result["best_lag_samples"] * dt
                bins = [[lag, value] for lag, value in series]
                metrics["series_columns"] = ["lag_samples", "value"]
                units.update(best_lag_s="s")
                if comparison_pairs is not None:
                    other_unit = sources[1]["unit"]
                    units["covariance_population"] = f"{unit}·{other_unit}" if unit and other_unit else None
                    limitations.append("Correlation does not establish causation; synchronisation is assumed "
                                       f"from the '{options['alignment']}' alignment.")
                    if comparisons is not None:
                        panels.append(self._preview(result_id, sources[1], comparisons))
                else:
                    units["covariance_population"] = f"{unit}²" if unit else None
            elif tool == "transient":
                values = _contiguous(pairs, quality_policy)
                metrics.update(dsp.step_metrics(values, dt, **options))
                units.update({key: "s" for key in ("rise_time_s", "fall_time_s", "peak_time_s",
                                                    "settling_time_s")})
                units.update(initial_value=unit, final_value=unit, step_size=unit, peak_value=unit,
                             overshoot_pct="%")
                if metrics["settling_time_s"] is None:
                    warnings.append("Signal never settles inside the band before the window ends.")
            elif tool == "transform":
                derived, derived_rows, outcome = self._transform(
                    options, sources, pairs, comparison_pairs, quality_policy,
                )
                derived_values = [pair for _, _, (pair,) in derived_rows]
                output_stats = statistics(derived_values, variance_mode="population",
                                          quality_policy=quality_policy, unit=outcome["unit"])
                metrics["output"] = {key: output_stats[key] for key in (
                    "mean", "rms", "minimum", "maximum", "peak_to_peak", "valid_samples",
                    "excluded_samples", "quality_counts")}
                metrics["derived"] = derived
                metrics["details"] = outcome["details"]
                warnings.extend(outcome["warnings"])
                panels.append(self._preview(result_id, {"channel_id": derived["channel_id"]}, derived_rows))

            if comparison_pairs is not None and tool == "compare":
                metrics.update(correlation(pairs, comparison_pairs, quality_policy))
                panels.append(self._preview(result_id, sources[1], comparisons))
                other = sources[1]
                metrics["alignment"] = options["alignment"]
                limitations.append(
                    "Pairs aligned on a shared absolute time grid." if options["alignment"] == "time"
                    else "Pairs aligned by relative offset within each selected interval; no resampling.")
                if source["unit"] != other["unit"]:
                    warnings.append("Channel units differ; error metrics are not computed.")
                else:
                    metrics.update(_error_metrics(pairs, comparison_pairs, quality_policy))
                    units.update(mean_error=unit, rmse=unit, max_abs_error=unit)
                if options.get("max_lag") is not None:
                    left = _contiguous(pairs, quality_policy)
                    right = _contiguous(comparison_pairs, quality_policy)
                    result, series = dsp.cross_correlation(left, right, options["max_lag"], "coefficient")
                    metrics["cross_correlation"] = result
                    bins = [[lag, value] for lag, value in series]
                    metrics["series_columns"] = ["lag_samples", "value"]
                if metrics["pearson_r"] is None:
                    warnings.append("Pearson correlation is undefined for a constant channel.")
                limitations.append("Correlation does not establish causation.")
            if metrics["excluded_samples"]:
                warnings.append("Time-domain statistics exclude flagged or nonfinite samples.")
            if tool == "statistics":
                if metrics.get("skewness") is None:
                    warnings.append("Skewness requires at least 3 valid samples with nonzero variance.")
                if metrics.get("kurtosis_excess") is None:
                    warnings.append("Excess kurtosis requires at least 4 valid samples with nonzero variance.")

            summary = {
                **snapshot,
                "analysis_result_id": result_id,
                "analysis_type": tool,
                "task_id": task_id,
                "status": "succeeded",
                "computed_at": utc_now(),
                "metrics": {key: value for key, value in metrics.items() if key != "metrics"},
                "metric_entries": metrics_list,
                "metric_units": units,
                "warnings": warnings,
                "limitations": limitations,
                "previews": panels,
                "series_ref": f"/api/v1/workbench/runs/{result_id}/series" if bins is not None else None,
                "series_count": len(bins) if bins is not None else 0,
                "dependency_versions": {
                    "signal_analysis": VERSION,
                    "implementation": IMPLEMENTATION_VERSION,
                    "spectral": SPECTRAL_VERSION,
                    "processing": dsp.PROCESSING_VERSION,
                },
                "sample_window": {
                    "from_sample_index": source["first"],
                    "sample_count": source["count"],
                    "time_start_ns": source["time_start_ns"],
                    "time_end_ns": source["time_end_ns"],
                },
                "source_dataset_id": source["dataset_id"],
                "source_manifest_hash": source["manifest_hash"],
                "channel_id": source["channel_id"],
            }
            self._finish(result_id, "succeeded", summary, bins)
            return summary
        except Exception as exc:
            self._finish(result_id, "failed", {"error": str(exc) if isinstance(exc, ValueError)
                                               else "Analysis failed"}, None)
            raise

    def _transform(self, options, sources, pairs, comparison_pairs, quality_policy):
        source = sources[0]
        outcome = transforms.apply(
            options["operation"], options["parameters"], source, pairs,
            other=sources[1] if len(sources) > 1 else None,
            other_samples=comparison_pairs, quality_policy=quality_policy,
        )
        derivation = transforms.derivation(options["operation"], options["parameters"], sources, outcome)
        manifest = self.store.open_replay(source["dataset_id"]).manifest
        name = options.get("output_name") or f"{source['channel_name']}.{options['operation']}"
        channel = {"channel_id": str(uuid4()), "name": name, "unit": outcome["unit"]}
        if outcome["period_ns"] < 1:
            raise AnalysisError("ANALYSIS_INVALID_PARAMETERS", "Derived sample period must be >= 1 ns")
        writer = self.store.begin_derived(
            project_id=manifest["project_id"], channels=[channel], period_ns=outcome["period_ns"],
            source={"type": "derived", "source_id": derivation["derived_signal_id"],
                    "source_version": transforms.TRANSFORM_VERSION, "derivation": derivation},
            t0_ns=outcome["t0_ns"], clock_domain=manifest["time_base"]["clock_domain"],
        )
        values = outcome["values"]
        for start in range(0, len(values), 4096):
            writer.append_rows([[pair] for pair in values[start:start + 4096]])
        written = writer.finish()
        rows = [(index, outcome["t0_ns"] + index * outcome["period_ns"], (pair,))
                for index, pair in enumerate(values)]
        derived = {
            "dataset_id": written["dataset_id"], "manifest_hash": written["manifest_hash"],
            "channel_id": channel["channel_id"], "channel_name": name, "unit": outcome["unit"],
            "sample_count": written["total_sample_count"], "period_ns": outcome["period_ns"],
            "t0_ns": outcome["t0_ns"], "derived_signal_id": derivation["derived_signal_id"],
            "operation": options["operation"], "unit_rule": outcome["unit_rule"],
            "time_axis": outcome["time_axis"],
        }
        return derived, rows, outcome

    def workflow_snapshot(self, request):
        if not isinstance(request, dict):
            raise ValueError("Workflow request must be an object")
        steps, analysis = request.get("steps"), request.get("analysis")
        if not isinstance(steps, list) or not 1 <= len(steps) <= MAX_WORKFLOW_STEPS:
            raise ValueError(f"Workflow requires 1..{MAX_WORKFLOW_STEPS} transform steps")
        if any(not isinstance(step, dict) for step in steps):
            raise ValueError("Workflow steps must be objects")
        if not isinstance(analysis, dict) or analysis.get("tool") in (None, "transform"):
            raise ValueError("Workflow requires a terminal analysis other than transform")
        base = {"input": request.get("input"), "count": request.get("count"),
                "quality_policy": request.get("quality_policy")}
        for step in steps:
            self._snapshot({**_pick(step, _STEP_KEYS), **base, "tool": "transform"})
        self._snapshot({**_pick(analysis, _ANALYSIS_KEYS), **base})
        primary = Selection.parse(request["input"])
        return {
            "workflow_version": WORKFLOW_VERSION,
            "input": {"dataset_id": primary.dataset_id, "channel_id": primary.channel_id,
                      "first": primary.first, "manifest_hash": primary.manifest_hash},
            "count": request["count"],
            "quality_policy": normalize_quality_policy(request.get("quality_policy")),
            "steps": [_pick(step, _STEP_KEYS) for step in steps],
            "analysis": _pick(analysis, _ANALYSIS_KEYS),
        }

    def run_workflow(self, request, *, result_id=None, task_id=None, correlation_id=None):
        plan = self.workflow_snapshot(request)
        correlation_id = correlation_id or str(uuid4())
        current, count = plan["input"], plan["count"]
        nodes = []
        for index, step in enumerate(plan["steps"]):
            summary = self.run({**step, "tool": "transform", "input": current, "count": count,
                                "quality_policy": plan["quality_policy"]}, correlation_id=correlation_id)
            derived = summary["metrics"]["derived"]
            output = {"dataset_id": derived["dataset_id"], "channel_id": derived["channel_id"],
                      "manifest_hash": derived["manifest_hash"], "first": 0}
            nodes.append({
                "node": index, "tool": "transform", "operation": step["operation"],
                "analysis_result_id": summary["analysis_result_id"], "parameters": summary["parameters"],
                "input": {**current, "count": count}, "output": {**output, "count": derived["sample_count"]},
                "unit": derived["unit"], "version": transforms.TRANSFORM_VERSION,
                "warnings": summary["warnings"],
            })
            current, count = output, derived["sample_count"]
        if count > MAX_SAMPLES:
            raise AnalysisError("ANALYSIS_RESOURCE_LIMIT",
                                f"Workflow output has {count} samples; terminal analysis allows {MAX_SAMPLES}")
        final = self.run({**plan["analysis"], "input": current, "count": count,
                          "quality_policy": plan["quality_policy"]},
                         result_id=result_id, task_id=task_id, correlation_id=correlation_id)
        nodes.append({
            "node": len(plan["steps"]), "tool": final["tool"],
            "analysis_result_id": final["analysis_result_id"], "parameters": final["parameters"],
            "input": {**current, "count": count}, "version": SPECTRAL_VERSION if final["tool"] in (
                "fft", "stft") else VERSION,
        })
        final["workflow"] = {"workflow_version": WORKFLOW_VERSION, "request": plan, "nodes": nodes}
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("UPDATE analysis_runs SET summary=? WHERE id=?",
                               (json.dumps(final, allow_nan=False), final["analysis_result_id"]))
        return final

    def _preview(self, result_id, source, rows):
        frame, channels = display_frame(result_id, 0, (source["channel_id"],), rows, None,
                                        accepted=source.get("quality_policy", {}).get("include_codes", [0]))
        return {"frame": frame, "channels": channels, "last_value": list(rows[-1][2][0])}

    def _finish(self, result_id, status, summary, series):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                """UPDATE analysis_runs SET status=?, summary=?, series=?
                   WHERE id=? AND status='running'""",
                (status, json.dumps(summary, allow_nan=False),
                 json.dumps(series, allow_nan=False) if series is not None else None, result_id),
            )

    def list_runs(self):
        with closing(sqlite3.connect(self.database)) as connection:
            rows = connection.execute(
                "SELECT id, status, snapshot FROM analysis_runs ORDER BY rowid DESC LIMIT 50"
            ).fetchall()
        return [{"id": id_, "status": status, "tool": json.loads(snapshot).get("tool")}
                for id_, status, snapshot in rows]

    def get_result(self, result_id):
        with closing(sqlite3.connect(self.database)) as connection:
            row = connection.execute(
                "SELECT status, summary FROM analysis_runs WHERE id=?", (result_id,),
            ).fetchone()
        if row is None or row[0] != "succeeded":
            raise LookupError("Completed analysis result unavailable")
        return json.loads(row[1])

    def get_series(self, result_id, offset, count):
        if not 0 <= offset or not 1 <= count <= 512:
            raise ValueError("Series pages are limited to 512 bins")
        with closing(sqlite3.connect(self.database)) as connection:
            row = connection.execute(
                "SELECT series FROM analysis_runs WHERE id=? AND status='succeeded'", (result_id,),
            ).fetchone()
        if not row or row[0] is None:
            raise LookupError("Analysis series unavailable")
        series = json.loads(row[0])
        return {"offset": offset, "total": len(series), "bins": series[offset:offset + count]}
