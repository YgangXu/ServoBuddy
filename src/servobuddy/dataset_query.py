"""Dataset Query Port: bounded, validated sample windows for Analysis Service.

Analysis must not open Dataset files or SQLite tables directly. All reads go
through this port, which delegates to DatasetStore.open_replay.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from .signal_analysis import AnalysisError


QUALITY_NAMES = {
    0: "VALID",
    1: "MISSING",
    2: "SATURATED",
    3: "DECODE_ERROR",
    4: "CLOCK_UNCERTAIN",
}


@dataclass(frozen=True)
class SignalReference:
    signal_id: str
    source_dataset_id: str
    source_manifest_hash: str
    channel_id: str
    from_sample_index: int
    sample_count: int
    time_base: dict
    sampling_rate_hz: float
    unit: str | None
    dtype: str
    quality_policy: dict
    channel_name: str
    time_start_ns: int
    time_end_ns: int


@dataclass(frozen=True)
class SampleWindow:
    signal: SignalReference
    samples: tuple  # ((value, quality), ...)


class DatasetQueryPort(Protocol):
    def read_window(
        self,
        *,
        dataset_id: str,
        channel_id: str,
        from_sample_index: int,
        sample_count: int,
        expected_manifest_hash: str,
        quality_policy: dict,
        signal_id: str | None = None,
    ) -> SampleWindow:
        ...


class StoreDatasetQuery:
    """Adapter from DatasetStore to DatasetQueryPort."""

    def __init__(self, store):
        self.store = store

    def read_window(
        self,
        *,
        dataset_id: str,
        channel_id: str,
        from_sample_index: int,
        sample_count: int,
        expected_manifest_hash: str,
        quality_policy: dict,
        signal_id: str | None = None,
    ) -> SampleWindow:
        replay = self.store.open_replay(dataset_id)
        manifest = replay.manifest
        actual_hash = manifest["manifest_hash"]["value"]
        if expected_manifest_hash != actual_hash:
            raise AnalysisError("ANALYSIS_SNAPSHOT_MISMATCH", "Dataset Manifest Hash changed")
        channel = next(
            (item for item in manifest["channels"] if item["channel_id"] == channel_id),
            None,
        )
        if channel is None:
            raise ValueError("Channel does not belong to the Dataset")
        if not replay.first <= from_sample_index or from_sample_index + sample_count > replay.end:
            raise ValueError("Analysis window exceeds the Dataset")
        position = channel["layout_index"]
        pairs = []
        first_time = last_time = None
        for index, time_ns, samples in replay.samples(from_sample_index, sample_count):
            if first_time is None:
                first_time = time_ns
            last_time = time_ns
            pairs.append(samples[position])
        if len(pairs) != sample_count:
            raise ValueError("Analysis window exceeds the Dataset")
        signal = SignalReference(
            signal_id=signal_id or f"{dataset_id}:{channel_id}:{from_sample_index}:{sample_count}",
            source_dataset_id=dataset_id,
            source_manifest_hash=expected_manifest_hash,
            channel_id=channel_id,
            from_sample_index=from_sample_index,
            sample_count=sample_count,
            time_base=manifest["time_base"],
            sampling_rate_hz=manifest["sampling"]["rate_hz"],
            unit=channel["unit"] or None,
            dtype=channel.get("dtype", "float32"),
            quality_policy=quality_policy,
            channel_name=channel["name"],
            time_start_ns=first_time,
            time_end_ns=last_time,
        )
        return SampleWindow(signal=signal, samples=tuple(pairs))
