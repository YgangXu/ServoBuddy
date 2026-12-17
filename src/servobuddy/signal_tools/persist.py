"""Turn a pure tool result into an analysis-workbench artifact."""

from __future__ import annotations

from uuid import uuid4

import numpy as np

from servobuddy.signal_analysis import AnalysisError, valid_value
from servobuddy.signal_tools import execute
from servobuddy.signal_tools.core import Signal, ToolFailure


_PRESENTATION_TOOL = {
    "fft": "fft",
    "stft": "stft",
    "response": "response",
    "bode": "response",
    "derived": "transform",
    "waveform": "correlation",
    "metrics": "statistics",
    "histogram": "statistics",
}


def execute_v15(workbench, options, sources, pair_sets, quality_policy, result_id, task_id, correlation_id):
    result_id = result_id or str(uuid4())
    task_id = task_id or str(uuid4())
    signals = [
        _signal(source, pairs, quality_policy)
        for source, pairs in zip(sources, pair_sets, strict=True)
    ]
    try:
        outcome = execute(options["algorithm"], signals, options.get("v15_parameters") or {})
    except ToolFailure as exc:
        raise AnalysisError(exc.code, exc.message) from exc
    derived_meta = []
    for item in outcome.get("derived") or []:
        derived_meta.append(_write_derived(
            workbench, sources, item, options["algorithm"], options.get("v15_parameters") or {},
        ))
    presentation = outcome.get("presentation") or "metrics"
    tool_name = _PRESENTATION_TOOL.get(presentation, "statistics")
    metrics = dict(outcome.get("metrics") or {})
    metrics["metric_entries"] = outcome.get("metric_entries") or []
    metrics["algorithm_id"] = outcome["algorithm_id"]
    metrics["algorithm_version"] = outcome["algorithm_version"]
    metrics["status"] = outcome["status"]
    if outcome.get("series_columns"):
        metrics["series_columns"] = outcome["series_columns"]
    if outcome.get("series_units"):
        metrics["series_units"] = outcome["series_units"]
    if derived_meta:
        metrics["derived"] = derived_meta[0]
    warnings = [item["message"] if isinstance(item, dict) else str(item) for item in outcome.get("warnings") or []]
    bins = outcome.get("bins") or None
    summary = {
        "analysis_result_id": result_id,
        "analysis_run_id": result_id,
        "tool": tool_name,
        "algorithm": outcome["algorithm_id"],
        "algorithm_version": outcome["algorithm_version"],
        "request": {"tool": "v15", "algorithm": options["algorithm"], "parameters": options.get("v15_parameters") or {}},
        "parameters": options.get("v15_parameters") or {},
        "resolved_parameters": outcome.get("resolved") or {},
        "metrics": metrics,
        "metric_entries": outcome.get("metric_entries") or [],
        "warnings": warnings,
        "tables": outcome.get("tables") or [],
        "sources": sources,
        "series_ref": f"/api/v1/workbench/runs/{result_id}/series" if bins else None,
        "series_count": len(bins) if bins else 0,
        "bins": bins,
        "previews": [workbench._preview(result_id, sources[0], _rows(sources[0], pair_sets[0]))],
    }
    if metrics.get("frequency_resolution_hz") is not None:
        summary["metrics"]["frequency_resolution_hz"] = metrics["frequency_resolution_hz"]
    return _ensure_recorded(workbench, result_id, task_id, correlation_id, summary, outcome.get("bins"), sources, options)


def _ensure_recorded(workbench, result_id, task_id, correlation_id, summary, bins, sources, options):
    import json
    import sqlite3
    from contextlib import closing
    from servobuddy.dataset import utc_now
    snapshot = {
        "analysis_type": "v15",
        "tool": "v15",
        "algorithm": options["algorithm"],
        "parameters": options.get("v15_parameters") or {},
        "sources": sources,
        "schema_version": 2,
        "algorithm_version": summary["algorithm_version"],
        "correlation_id": correlation_id,
        "started_at": utc_now(),
    }
    with closing(sqlite3.connect(workbench.database)) as connection, connection:
        existing = connection.execute("SELECT 1 FROM analysis_runs WHERE id=?", (result_id,)).fetchone()
        if existing is None:
            connection.execute(
                "INSERT INTO analysis_runs VALUES (?, ?, 'running', ?, NULL, NULL)",
                (result_id, task_id, json.dumps(snapshot)),
            )
    workbench._finish(result_id, "succeeded", summary, bins)
    return summary


def _signal(source, pairs, quality_policy) -> Signal:
    values = []
    for value, quality in pairs:
        if not valid_value(value, quality, quality_policy) or not np.isfinite(value):
            values.append(np.nan)
        else:
            values.append(float(value))
    rate = source.get("rate_hz")
    t0 = source["time_base"]["t0_ns"] / 1e9
    return Signal(
        np.array(values, dtype=np.float64),
        float(rate) if rate else None,
        t0,
        source.get("unit") or "1",
        source.get("channel_name") or source.get("channel_id") or "signal",
        source.get("signal_id") or source.get("channel_id") or "signal",
    )


def _rows(source, pairs):
    rows = []
    period = source["time_base"]["period_ns"]
    t0 = source["time_base"]["t0_ns"]
    first = source["first"]
    for offset, pair in enumerate(pairs):
        rows.append((first + offset, t0 + (first + offset) * period, (pair,)))
    return rows


def _write_derived(workbench, sources, item, algorithm, parameters):
    source = sources[0]
    manifest = workbench.store.open_replay(source["dataset_id"]).manifest
    period = source["time_base"]["period_ns"]
    if item.get("sample_rate_hz"):
        period = max(1, int(round(1e9 / float(item["sample_rate_hz"]))))
    t0 = int(round(float(item.get("t0_seconds") or 0) * 1e9))
    channel_id = str(uuid4())
    name = item.get("name") or f"{source.get('channel_name') or 'signal'}.{algorithm}"
    channel = {"channel_id": channel_id, "name": name, "unit": item.get("unit") or source.get("unit") or "1"}
    # Dataset source_refs allow only the five identity fields and at most two parents.
    # The full parent list, including names, stays in details for the provenance pane.
    parents = [{
        "dataset_id": parent["dataset_id"],
        "manifest_hash": parent["manifest_hash"],
        "channel_id": parent["channel_id"],
        "from_sample_index": int(parent["first"]),
        "sample_count": int(parent["count"]),
    } for parent in sources]
    parent_details = [{
        **ref,
        "channel_name": parent.get("channel_name"),
    } for ref, parent in zip(parents, sources)]
    writer = workbench.store.begin_derived(
        project_id=manifest["project_id"],
        channels=[channel],
        period_ns=period,
        source={
            "type": "derived",
            "source_id": str(uuid4()),
            "source_version": "sb-signal-v15.1",
            "derivation": {
                "derived_signal_id": str(uuid4()),
                "operation": algorithm,
                "operation_version": "sb-signal-v15.1",
                "parameters": parameters,
                "source_refs": parents[:2],
                "details": {"parents": parent_details},
                "unit_rule": "preserve",
                "time_axis": {"t0_ns": t0, "period_ns": period},
            },
        },
        t0_ns=t0,
        clock_domain=manifest["time_base"]["clock_domain"],
    )
    rows = []
    for value in item["values"]:
        finite = value is not None and np.isfinite(value)
        rows.append([(float(value) if finite else 0.0, 0 if finite else 3)])
    for start in range(0, len(rows), 4096):
        writer.append_rows(rows[start:start + 4096])
    written = writer.finish()
    return {
        "dataset_id": written["dataset_id"],
        "manifest_hash": written["manifest_hash"],
        "channel_id": channel_id,
        "channel_name": name,
        "unit": channel["unit"],
        "sample_count": written["total_sample_count"],
    }
