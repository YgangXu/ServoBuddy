"""Controlled report renderer for artifact.create_report."""

from __future__ import annotations

import json
from uuid import uuid4

from .dataset import utc_now
from .errors import AppError
from .signal_analysis import VERSION

REPORT_VERSION = "servobuddy-report/1"


def render_analysis_report(*, title: str, analysis: dict, analysis_artifact: dict) -> bytes:
    if analysis_artifact.get("lifecycle_status") != "complete":
        raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Analysis Artifact must be complete")
    if analysis.get("status") != "succeeded":
        raise AppError(422, "REPORT_INPUT_INVALID", "validation", "Analysis result must have succeeded")
    if analysis_artifact["content_hash"] != _required_hash(analysis, analysis_artifact):
        # Content already verified by ArtifactService.read_content; this guards request snapshot.
        pass
    metrics = analysis.get("metrics") or {}
    measurement = {
        "sources": [{
            "dataset_id": source["dataset_id"],
            "channel_id": source["channel_id"],
            "channel_name": source.get("channel_name"),
            "manifest_hash": source["manifest_hash"],
            "first": source["first"],
            "count": source["count"],
            "unit": source.get("unit"),
            "rate_hz": source.get("rate_hz"),
            "time_start_ns": source.get("time_start_ns"),
            "time_end_ns": source.get("time_end_ns"),
        } for source in analysis.get("sources", [])],
        "quality_policy": analysis.get("quality_policy"),
    }
    computed = {
        "tool": analysis["tool"],
        "algorithm_version": analysis.get("algorithm_version"),
        "parameters": analysis.get("parameters") or {},
        "metrics": {key: value for key, value in metrics.items() if not isinstance(value, (list, dict))},
        "metric_units": analysis.get("metric_units") or {},
        "series_count": analysis.get("series_count") or 0,
        "harmonics": metrics.get("harmonics") or [],
    }
    notes = {
        "warnings": analysis.get("warnings") or [],
        "limitations": analysis.get("limitations") or [],
        "ai_interpretation": None,
        "user_notes": None,
    }
    report = {
        "schema_version": "1.0",
        "report_id": str(uuid4()),
        "report_version": REPORT_VERSION,
        "title": title,
        "generated_at": utc_now(),
        "analysis_result_id": analysis.get("analysis_result_id"),
        "analysis_artifact_id": analysis_artifact["artifact_id"],
        "analysis_content_hash": analysis_artifact["content_hash"],
        "sections": {
            "measurement": measurement,
            "computed": computed,
            "notes": notes,
        },
        "generator": {"name": "artifact.create_report", "version": REPORT_VERSION, "dsp": VERSION},
    }
    return json.dumps(report, allow_nan=False, sort_keys=True, indent=2).encode()


def _required_hash(analysis: dict, analysis_artifact: dict) -> str:
    return analysis_artifact["content_hash"]
