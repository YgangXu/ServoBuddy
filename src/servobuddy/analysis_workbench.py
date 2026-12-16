"""Application tool contract, Dataset inspection and immutable result storage."""

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from threading import BoundedSemaphore
from uuid import uuid4

from .dataset import utc_now
from .dataset_query import StoreDatasetQuery
from .display import display_frame
from .signal_analysis import (
    AnalysisError, IMPLEMENTATION_VERSION, MAX_FFT, MAX_SAMPLES, VERSION,
    correlation, normalize_quality_policy, spectrum, statistics,
)

TOOLS = ("statistics", "fft", "compare")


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
        if tool not in TOOLS or type(count) is not int or not 1 <= count <= MAX_SAMPLES:
            raise ValueError("Choose a supported tool and a sample count from 1 to 32768")
        primary = Selection.parse(body.get("input"))
        secondary = Selection.parse(body.get("comparison")) if tool == "compare" else None
        quality_policy = normalize_quality_policy(body.get("quality_policy"))
        options = {}
        if tool == "statistics":
            variance_mode = body.get("variance_mode")
            if variance_mode not in ("population", "sample"):
                raise ValueError("statistics requires variance_mode 'population' or 'sample'")
            options["variance_mode"] = variance_mode
        if tool == "fft":
            options.update(_spectral_options(body))
        resource_limits = body.get("resource_limits")
        if resource_limits is not None and not isinstance(resource_limits, dict):
            raise ValueError("resource_limits must be an object")
        return tool, count, primary, secondary, options, quality_policy, resource_limits or {}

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
                other, comparisons, comparison_pairs = self._read(secondary, count, quality_policy)
                if source["time_base"]["period_ns"] != other["time_base"]["period_ns"]:
                    raise AnalysisError("ANALYSIS_RATE_MISMATCH", "Comparison requires matching sample periods")
                sources.append(other)
            return self._execute(
                tool, options, sources, rows, pairs, comparisons, comparison_pairs,
                quality_policy, resource_limits, result_id, task_id, correlation_id,
            )
        finally:
            self.capacity.release()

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
            "parameter_schema_version": 1,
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
            if tool == "statistics":
                metrics = statistics(
                    pairs, variance_mode=options["variance_mode"],
                    quality_policy=quality_policy, unit=unit,
                )
            else:
                # FFT / compare still need base quality filtering for time-domain summary.
                metrics = statistics(
                    pairs, variance_mode="population",
                    quality_policy=quality_policy, unit=unit,
                )
            metrics_list = list(metrics.get("metrics") or [])
            panels = [self._preview(result_id, source, rows)]
            bins = None
            warnings = []
            limitations = []
            if tool == "fft":
                spectral, bins = spectrum(pairs, source["rate_hz"], **options)
                metrics.update(spectral)
                limitations.append("Peak and harmonic frequencies are bin estimates; no interpolation.")
                if spectral["zero_padded"]:
                    limitations.append("Zero-padding only densifies the frequency grid; true resolution is "
                                       f"{spectral['true_resolution_hz']:.6g} Hz.")
                if spectral["unused_tail_samples"]:
                    warnings.append(f"Welch left {spectral['unused_tail_samples']} tail samples unused.")
            if comparison_pairs is not None:
                metrics.update(correlation(pairs, comparison_pairs))
                panels.append(self._preview(result_id, sources[1], comparisons))
                limitations.append("Pairs aligned by relative offset within each selected interval; no resampling.")
                if sources[0]["unit"] != sources[1]["unit"]:
                    warnings.append("Channel units differ; comparison uses independent waveforms.")
                if metrics["pearson_r"] is None:
                    warnings.append("Pearson correlation is undefined for a constant channel.")
            if metrics["excluded_samples"]:
                warnings.append("Time-domain statistics exclude flagged or nonfinite samples.")
            if metrics.get("skewness") is None and tool == "statistics":
                warnings.append("Skewness requires at least 3 valid samples with nonzero variance.")
            if metrics.get("kurtosis_excess") is None and tool == "statistics":
                warnings.append("Excess kurtosis requires at least 4 valid samples with nonzero variance.")

            units = {key: unit for key in (
                "mean", "median", "rms", "peak", "peak_to_peak", "standard_deviation",
                "minimum", "maximum",
            )}
            units.update(variance=f"{unit}²" if unit else None, skewness=None, kurtosis_excess=None)
            if bins is not None:
                units.update(dominant_frequency_hz="Hz", dominant_amplitude=unit,
                             frequency_resolution_hz="Hz", true_resolution_hz="Hz", enbw_hz="Hz",
                             thd_ratio=None,
                             noise_floor_psd=f"{unit}²/Hz" if unit else None,
                             total_psd_power=f"{unit}²" if unit else None)
                metrics["series_columns"] = ["frequency_hz", "amplitude", "psd", "asd", "phase_rad"]
                metrics["series_units"] = [
                    "Hz", unit, f"{unit}²/Hz" if unit else None, f"{unit}/√Hz" if unit else None, "rad",
                ]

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

    def _preview(self, result_id, source, rows):
        frame, channels = display_frame(result_id, 0, (source["channel_id"],), rows, None)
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
