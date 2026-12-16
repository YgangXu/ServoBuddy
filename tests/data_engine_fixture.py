"""Deterministic section 8.2-8.5 contract fixture, driven by the test caller."""

import math
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from struct import iter_unpack, pack
from uuid import uuid4


@dataclass(frozen=True)
class RawSampleBatch:
    stream_id: str
    source_id: str
    source_version: str
    clock_domain: str
    first_sample_index: int
    sample_count: int
    channel_ids: tuple[str, ...]
    values: bytes
    quality_codes: bytes
    produced_at: str
    dtype: str = "float32"
    layout: str = "sample-major"


class Simulator:
    source_id = "offline-simulator"
    source_version = "fixture-v0"
    clock_domain = "simulator"
    channel_ids = ("speed", "current")

    def batch(self, stream_id, first, count):
        values = b"".join(pack("<ff", index, -index) for index in range(first, first + count))
        return RawSampleBatch(
            stream_id, self.source_id, self.source_version, self.clock_domain,
            first, count, self.channel_ids, values, bytes(count * len(self.channel_ids)),
            "2026-01-01T00:00:00Z",
        )


class Monitor:
    def __init__(self, stream, capacity):
        self.stream = stream
        self.frames = deque(maxlen=capacity)
        self.received = 0
        self.dropped = 0

    def latest(self):
        return self.frames[-1] if self.frames else None

    @property
    def stopped(self):
        return self.stream.state == "stopped"


class Stream:
    def __init__(self, source, *, t0_ns, period_ns, recording_capacity):
        if period_ns <= 0 or recording_capacity <= 0:
            raise ValueError("Invalid stream fixture configuration")
        self.id = str(uuid4())
        self.state = "created"
        self.source = source
        self.t0_ns = t0_ns
        self.period_ns = period_ns
        self.next_index = 0
        self.recording = deque()
        self.recording_capacity = recording_capacity
        self.recording_high_water = 0
        self.recording_status = "idle"
        self.recording_rejected_samples = 0
        self.monitors = []
        self.events = []

    def start(self):
        if self.state != "created":
            raise ValueError("STREAM_STATE_CONFLICT")
        self.state = "streaming"

    def stop(self):
        if self.recording_status == "recording":
            self.stop_recording()
        self.state = "stopped"

    def start_recording(self):
        if self.state != "streaming" or self.recording_status == "recording":
            raise ValueError("RECORDING_STATE_CONFLICT")
        self.recording = deque()
        self.recording_high_water = 0
        self.recording_rejected_samples = 0
        self.recording_status = "recording"

    def stop_recording(self):
        if self.recording_status != "recording":
            raise ValueError("RECORDING_STATE_CONFLICT")
        self.recording_status = "stopped"

    def subscribe(self, capacity):
        if capacity <= 0:
            raise ValueError("Invalid display capacity")
        monitor = Monitor(self, capacity)
        self.monitors.append(monitor)
        return monitor

    def _reject(self, reason, batch, *, stop=False):
        self.events.append(reason)
        if self.recording_status == "recording":
            self.recording_status = "incomplete"
            self.recording_rejected_samples += max(batch.sample_count, 0)
        if stop:
            self.stop()
        raise ValueError(reason)

    def submit(self, batch):
        if self.state != "streaming":
            raise ValueError("STREAM_NOT_RUNNING")
        if batch.stream_id != self.id or batch.source_id != self.source.source_id:
            self._reject("BATCH_SOURCE_MISMATCH", batch)
        if (batch.source_version, batch.clock_domain) != (
            self.source.source_version, self.source.clock_domain,
        ):
            self._reject("STREAM_TIME_BASE_CHANGED", batch, stop=True)

        width = len(self.source.channel_ids)
        length = batch.sample_count * width
        try:
            produced = datetime.fromisoformat(batch.produced_at)
            valid_timestamp = produced.utcoffset() == timezone.utc.utcoffset(None)
        except ValueError:
            valid_timestamp = False
        if (
            not valid_timestamp or batch.sample_count <= 0
            or batch.channel_ids != self.source.channel_ids
            or batch.dtype != "float32" or batch.layout != "sample-major"
            or len(batch.values) != length * 4 or len(batch.quality_codes) != length
            or any(code > 4 for code in batch.quality_codes)
            or any(not math.isfinite(value) for (value,) in iter_unpack("<f", batch.values))
        ):
            self._reject("BATCH_INVALID", batch)
        if batch.first_sample_index != self.next_index:
            self._reject("BATCH_SEQUENCE_DISCONTINUITY", batch)

        self.next_index += batch.sample_count
        if self.recording_status == "recording":
            if len(self.recording) == self.recording_capacity:
                self.recording_status = "incomplete"
                self.recording_rejected_samples += batch.sample_count
                self.events.append("BUFFER_OVERFLOW")
            else:
                self.recording.append(batch)
                self.recording_high_water = max(self.recording_high_water, len(self.recording))

        # A display-only projection. No DisplayFrame wire format is frozen here.
        offset = batch.first_sample_index + batch.sample_count - 1
        frame = (
            offset, self.t0_ns + offset * self.period_ns, batch.channel_ids,
            tuple(value for (value,) in iter_unpack("<f", batch.values[-width * 4:])),
            tuple(batch.quality_codes[-width:]),
        )
        for monitor in self.monitors:
            monitor.received += 1
            if len(monitor.frames) == monitor.frames.maxlen:
                monitor.dropped += 1
            monitor.frames.append(frame)
