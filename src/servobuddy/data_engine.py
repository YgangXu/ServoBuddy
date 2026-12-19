"""Simulator source, validated Stream and independent recording lifecycle."""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from math import isfinite
from queue import Empty, Full, Queue
from struct import pack, unpack
from typing import Protocol
from uuid import NAMESPACE_URL, uuid4, uuid5

from .dataset import utc_now


@dataclass(frozen=True)
class Batch:
    stream_id: str
    source_id: str
    source_version: str
    produced_at: str
    clock_domain: str
    period_ns: int
    first: int
    channels: tuple[str, ...]
    rows: tuple[tuple[tuple[float, int], ...], ...]
    times_ns: tuple[int, ...] | None = None


class DataSource(Protocol):
    id: str
    version: str
    clock_domain: str
    channels: tuple[tuple[str, str, str], ...]

    def start(self) -> None: ...
    def stop(self) -> None: ...
    def read_batch(self, stream_id: str, period_ns: int, count: int) -> Batch: ...


class Simulator:
    id = str(uuid5(NAMESPACE_URL, "servobuddy:simulator:v0"))
    version = "simulator-v0"
    clock_domain = "simulator"
    channels = tuple(
        (str(uuid5(NAMESPACE_URL, f"servobuddy:simulator:{name}")), name, unit)
        for name, unit in (("speed", "rad/s"), ("current", "A"))
    )

    def __init__(self):
        self.running = False
        self.index = 0
        self.overrides = {}

    def start(self):
        if self.running:
            raise ValueError("Simulator is already running")
        self.running = True
        self.index = 0
        self.overrides = {}

    def stop(self):
        self.running = False

    def write(self, channel_id, value):
        if not self.running:
            raise ValueError("Write requires RUNNING")
        if channel_id not in {channel[0] for channel in self.channels}:
            raise ValueError("Write address is not being sampled")
        number = float(value)
        if number != number or number in (float("inf"), float("-inf")):
            raise ValueError("Write value is invalid")
        self.overrides[channel_id] = number

    def read_batch(self, stream_id, period_ns, count):
        if not self.running or not 0 < count <= 1024:
            raise ValueError("Unavailable source or invalid batch size")
        first = self.index
        self.index += count
        speed = self.overrides.get(self.channels[0][0])
        current = self.overrides.get(self.channels[1][0])
        return Batch(
            stream_id, self.id, self.version, utc_now(), self.clock_domain, period_ns, first,
            tuple(channel[0] for channel in self.channels),
            tuple((
                (speed if speed is not None else (i % 1000) / 4, 0),
                (current if current is not None else -(i % 1000) / 8, 0),
            ) for i in range(first, self.index)),
        )


class Monitor:
    def __init__(self, capacity):
        if capacity <= 0:
            raise ValueError("Display capacity must be positive")
        self.frames = Queue(maxsize=capacity)
        self.dropped = self.received = 0
        self.stopped = False

    def _offer(self, frame):
        try:
            self.frames.put_nowait(frame)
        except Full:
            try:
                self.frames.get_nowait()
                self.dropped += 1
            except Empty:
                pass
            self.frames.put_nowait(frame)
        self.received += 1

    def latest(self):
        frame = None
        while True:
            try:
                frame = self.frames.get_nowait()
            except Empty:
                return frame


class Recording:
    def __init__(self, writer, capacity):
        self.writer = writer
        self.capacity = capacity
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dataset")
        self.pending = deque()
        self.failure = None

    def _collect(self):
        while self.pending and self.pending[0].done():
            self.pending.popleft().result()

    def offer(self, batch):
        if self.failure is not None:
            return
        try:
            self._collect()
            if len(self.pending) >= self.capacity:
                self.failure = "Recording queue overflow"
            else:
                self.pending.append(self.executor.submit(self.writer.append, batch))
        except Exception as exc:
            self.failure = str(exc)

    def finish(self, exclusive_end):
        self.executor.shutdown(wait=True)
        try:
            self._collect()
            if self.failure is not None:
                raise ValueError(self.failure)
            self.writer.finish(exclusive_end)
        except Exception as exc:
            self.writer.store.fail(self.writer.dataset_id, "incomplete", str(exc))
            raise
        return self.writer.dataset_id


class Stream:
    """One caller owns stream control and fan-out; disk writes use a worker."""

    def __init__(self, source: DataSource, project_id, *, period_ns=1_000_000, recording_capacity=32):
        if period_ns <= 0 or recording_capacity <= 0:
            raise ValueError("Unsupported Stream configuration")
        self.source = source
        self.project_id = project_id
        self.period_ns = period_ns
        self.t0_ns = self.next_index = 0
        self.capacity = recording_capacity
        self.id = str(uuid4())
        self.state = "created"
        self.recording = None
        self.monitors = []
        self.batch_monitors = []

    def start(self):
        if self.state != "created":
            raise ValueError("Stream cannot be restarted")
        self.source.start()
        self.state = "streaming"

    def subscribe(self, capacity=2):
        monitor = Monitor(capacity)
        monitor.stopped = self.state == "stopped"
        self.monitors.append(monitor)
        return monitor

    def subscribe_batches(self, capacity=8):
        monitor = Monitor(capacity)
        self.batch_monitors.append(monitor)
        return monitor

    def unsubscribe(self, monitor):
        subscribers = self.batch_monitors if monitor in self.batch_monitors else self.monitors
        subscribers.remove(monitor)
        monitor.stopped = True

    def start_recording(self, store):
        if self.state != "streaming" or self.recording is not None:
            raise ValueError("Recording state conflict")
        self.recording = Recording(store.begin(self), self.capacity)

    def stop_recording(self):
        if self.recording is None:
            raise ValueError("No active recording")
        recording, self.recording = self.recording, None
        return recording.finish(self.next_index)

    def stop(self):
        try:
            if self.recording is not None:
                self.stop_recording()
        finally:
            self.source.stop()
            self.state = "stopped"
            for monitor in self.monitors + self.batch_monitors:
                monitor.stopped = True

    def step(self, count):
        if self.state != "streaming":
            raise ValueError("Stream is stopped")
        self.submit(self.source.read_batch(self.id, self.period_ns, count))

    def submit(self, batch):
        if self.state != "streaming":
            raise ValueError("Stream is stopped")
        try:
            batch = self._validate(batch)
        except (ValueError, OverflowError) as exc:
            if self.recording is not None and self.recording.failure is None:
                self.recording.failure = str(exc)
            raise
        self.next_index += len(batch.rows)
        if self.recording is not None:
            self.recording.offer(batch)
        last = self.next_index - 1
        frame = (last, self.t0_ns + last * self.period_ns, batch.channels, batch.rows[-1])
        for monitor in self.monitors:
            monitor._offer(frame)
        for monitor in self.batch_monitors:
            monitor._offer(batch)

    def _validate(self, batch):
        channels = tuple(channel[0] for channel in self.source.channels)
        if (batch.stream_id, batch.source_id, batch.source_version, batch.clock_domain, batch.period_ns) != (
            self.id, self.source.id, self.source.version, self.source.clock_domain, self.period_ns,
        ):
            raise ValueError("DATASET_PROFILE_UNSUPPORTED")
        if datetime.fromisoformat(batch.produced_at).utcoffset() != timezone.utc.utcoffset(None):
            raise ValueError("Invalid batch production timestamp")
        if batch.channels != channels or batch.first != self.next_index or not 0 < len(batch.rows) <= 1024:
            raise ValueError("Invalid batch shape or sequence")
        if batch.times_ns is not None and (
            len(batch.times_ns) != len(batch.rows)
            or any(type(stamp) is not int or stamp < 0 for stamp in batch.times_ns)
        ):
            raise ValueError("Invalid batch timestamps")
        rows = []
        for row in batch.rows:
            if len(row) != len(channels):
                raise ValueError("Invalid batch channel count")
            normalized = []
            for value, quality in row:
                value = unpack("<f", pack("<f", value))[0]
                if not isfinite(value) or type(quality) is not int or not 0 <= quality <= 4:
                    raise ValueError("Invalid sample or quality")
                normalized.append((value, quality))
            rows.append(tuple(normalized))
        return replace(batch, rows=tuple(rows))
