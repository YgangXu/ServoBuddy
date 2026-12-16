"""Application tool contract, Dataset inspection and immutable result storage."""

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from threading import BoundedSemaphore
from uuid import uuid4

from .dataset import _dataset_label, utc_now
from .display import display_frame
from .signal_analysis import (
    AnalysisError, MAX_FFT, MAX_SAMPLES, VERSION, correlation, spectrum, statistics,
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
        first = value.get("first")
        if type(first) is not int or not 0 <= first < 2**53:
            raise ValueError("First sample must be a nonnegative safe integer")
        return cls(value["dataset_id"], value["channel_id"], first, value["manifest_hash"])


class AnalysisWorkbench:
    def __init__(self, store):
        self.store = store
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

    def _read(self, selection, count):
        replay = self.store.open_replay(selection.dataset_id)
        manifest = replay.manifest
        if selection.manifest_hash != manifest["manifest_hash"]["value"]:
            raise AnalysisError("ANALYSIS_SNAPSHOT_MISMATCH", "Dataset Manifest Hash changed")
        channels = manifest["channels"]
        channel = next((channel for channel in channels if channel["channel_id"] == selection.channel_id), None)
        if channel is None:
            raise ValueError("Channel does not belong to the Dataset")
        if not replay.first <= selection.first or selection.first + count > replay.end:
            raise ValueError("Analysis window exceeds the Dataset")
        position = channel["layout_index"]
        rows = [(index, time, (samples[position],))
                for index, time, samples in replay.samples(selection.first, count)]
        unit = channel["unit"] or None
        source = {
            "dataset_id": selection.dataset_id, "channel_id": selection.channel_id,
            "manifest_hash": selection.manifest_hash, "first": selection.first, "count": count,
            "channel_name": channel["name"], "unit": unit, "rate_hz": manifest["sampling"]["rate_hz"],
            "time_base": manifest["time_base"], "time_start_ns": rows[0][1], "time_end_ns": rows[-1][1],
        }
        return source, rows

    def _snapshot(self, request):
        tool, count = request.get("tool"), request.get("count")
        if tool not in TOOLS or type(count) is not int or not 1 <= count <= MAX_SAMPLES:
            raise ValueError("Choose a supported tool and a sample count from 1 to 32768")
        primary = Selection.parse(request.get("input"))
        secondary = Selection.parse(request.get("comparison")) if tool == "compare" else None
        options = {}
        if tool == "fft":
            nfft, window, remove_dc = request.get("nfft"), request.get("window"), request.get("remove_dc")
            if type(nfft) is not int or nfft > MAX_FFT or type(remove_dc) is not bool or not isinstance(window, str):
                raise ValueError("Invalid FFT parameters")
            options.update(nfft=nfft, window=window, remove_dc=remove_dc)
        return tool, count, primary, secondary, options

    def run(self, request, *, result_id=None, task_id=None, correlation_id=None):
        tool, count, primary, secondary, options = self._snapshot(request)
        if not self.capacity.acquire(blocking=False):
            raise AnalysisError("ANALYSIS_BUSY", "Another analysis is running")
        try:
            source, rows = self._read(primary, count)
            sources = [source]
            comparisons = None
            if secondary:
                other, comparisons = self._read(secondary, count)
                if source["time_base"]["period_ns"] != other["time_base"]["period_ns"]:
                    raise AnalysisError("ANALYSIS_RATE_MISMATCH", "Comparison requires matching sample periods")
                sources.append(other)
            return self._execute(
                tool, options, sources, rows, comparisons, result_id, task_id, correlation_id,
            )
        finally:
            self.capacity.release()

    def _execute(self, tool, options, sources, rows, comparisons, result_id=None, task_id=None, correlation_id=None):
        result_id = result_id or str(uuid4())
        task_id = task_id or str(uuid4())
        correlation_id = correlation_id or str(uuid4())
        snapshot = {
            "tool": tool, "parameters": options, "sources": sources, "schema_version": 1,
            "algorithm_version": VERSION, "quality_policy": {"include": [0]},
            "resource_limits": {"max_samples_per_selection": MAX_SAMPLES, "max_nfft": MAX_FFT},
            "correlation_id": correlation_id, "started_at": utc_now(),
        }
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("INSERT INTO analysis_runs VALUES (?, ?, 'running', ?, NULL, NULL)",
                               (result_id, task_id, json.dumps(snapshot)))
        try:
            values = [row[2][0] for row in rows]
            source = sources[0]
            metrics = statistics(values)
            panels = [self._preview(result_id, source, rows)]
            bins = None
            warnings = []
            limitations = []
            if tool == "fft":
                spectral, bins = spectrum(values, source["rate_hz"], **options)
                metrics.update(spectral)
                limitations.append("Single-window periodogram; dominant and harmonic frequencies are bin estimates.")
            if comparisons is not None:
                other_values = [row[2][0] for row in comparisons]
                metrics.update(correlation(values, other_values))
                panels.append(self._preview(result_id, sources[1], comparisons))
                limitations.append("Pairs aligned by relative offset within each selected interval; no resampling.")
                if sources[0]["unit"] != sources[1]["unit"]:
                    warnings.append("Channel units differ; comparison uses independent waveforms.")
                if metrics["pearson_r"] is None:
                    warnings.append("Pearson correlation is undefined for a constant channel.")
            if metrics["excluded_samples"]:
                warnings.append("Time-domain statistics exclude flagged or nonfinite samples.")
            unit = source["unit"]
            units = {key: unit for key in (
                "mean", "rms", "peak", "peak_to_peak", "standard_deviation", "minimum", "maximum",
            )}
            units.update(variance=f"{unit}²" if unit else None)
            if bins is not None:
                units.update(dominant_frequency_hz="Hz", dominant_amplitude=unit,
                             noise_floor_psd=f"{unit}²/Hz" if unit else None,
                             total_psd_power=f"{unit}²" if unit else None)
            summary = {
                **snapshot, "analysis_result_id": result_id, "task_id": task_id, "status": "succeeded",
                "computed_at": utc_now(), "metrics": metrics, "metric_units": units,
                "warnings": warnings, "limitations": limitations, "previews": panels,
                "series_ref": f"/api/v1/workbench/runs/{result_id}/series" if bins is not None else None,
                "series_count": len(bins) if bins is not None else 0,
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
        return [{"id": id_, "status": status, "tool": json.loads(snapshot)["tool"]}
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
