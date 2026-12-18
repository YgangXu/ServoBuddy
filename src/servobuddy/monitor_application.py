"""Application use cases for a single local Monitor workspace."""

from queue import Empty
from threading import Event, Lock, Thread
from uuid import NAMESPACE_URL, uuid5

from .analysis_job import AnalysisJobs
from .analysis_workbench import AnalysisWorkbench
from .data_engine import Simulator, Stream
from .dataset import DatasetStore, _dataset_label
from .display import DisplayHistory, FrameBuffers, WINDOW


class MonitorApplication:
    def __init__(self, workspace):
        self.store = DatasetStore(workspace)
        self.store.recover()
        self.analysis = AnalysisWorkbench(self.store)
        self.project_id = str(uuid5(NAMESPACE_URL, str(self.store.workspace)))
        self.jobs = AnalysisJobs(self.analysis, self.project_id)
        self.jobs.start()
        self.source = Simulator()
        self.connected = False
        self.stream = None
        self.history = DisplayHistory()
        self.frames = FrameBuffers()
        self.commands = Lock()
        self.producer_lock = Lock()
        self.replay_lock = Lock()
        self.replay = None
        self.shutdown_event = Event()
        self.display_ready = Event()
        self.error = None
        self.sampling = Thread(target=self._sample, name="simulator-sampling", daemon=True)
        self.display = Thread(target=self._display, name="monitor-display", daemon=True)
        self.sampling.start()
        self.display.start()

    def variables(self):
        return [{"id": id_, "name": name, "unit": unit, "source": "Simulator"}
                for id_, name, unit in self.source.channels]

    def status(self):
        stream = self.stream
        queue = stream.recording if stream else None
        return {
            "project_id": self.project_id, "source_id": self.source.id,
            "connected": self.connected, "stream_id": stream.id if stream else None,
            "stream": stream.state if stream else "stopped", "rate_hz": 1000,
            "recording": ("incomplete" if queue.failure else "recording") if queue else "idle",
            "dataset_id": queue.writer.dataset_id if queue else None,
            "dataset_label": (
                _dataset_label(queue.writer.manifest.get("created_at")) if queue else None
            ),
            "error": self.error,
            "display": {"evicted_samples": self.history.coalesced_samples,
                        "dropped_batches": self.batch_subscription.dropped if stream else 0},
        }

    def connect(self):
        with self.commands:
            self.connected = True

    def disconnect(self):
        with self.commands:
            self._stop_stream()
            self.connected = False

    def start_stream(self):
        with self.commands, self.producer_lock:
            if not self.connected:
                raise ValueError("请先连接模拟器")
            if self.stream and self.stream.state == "streaming":
                return
            stream = Stream(self.source, self.project_id)
            self.history = DisplayHistory()
            self.batch_subscription = stream.subscribe_batches(capacity=8)
            stream.start()
            self.stream = stream
            self.error = None

    def _stop_stream(self):
        with self.producer_lock:
            stream = self.stream
            if not stream or stream.state != "streaming":
                return
            recording, stream.recording = stream.recording, None
            end = stream.next_index
            stream.stop()
        if recording:
            recording.finish(end)

    def stop_stream(self, stream_id):
        with self.commands:
            if not self.stream or self.stream.id != stream_id:
                raise LookupError("Stream unavailable")
            self._stop_stream()

    def start_recording(self):
        with self.commands, self.producer_lock:
            if not self.stream:
                raise ValueError("请先开始数据流")
            self.stream.start_recording(self.store)
            return self.stream.recording.writer.dataset_id

    def stop_recording(self, dataset_id):
        with self.commands:
            with self.producer_lock:
                stream = self.stream
                recording = stream.recording if stream else None
                if not recording or recording.writer.dataset_id != dataset_id:
                    raise LookupError("Recording unavailable")
                stream.recording = None
                end = stream.next_index
            return recording.finish(end)

    def _sample(self):
        while not self.shutdown_event.wait(0.016):
            with self.producer_lock:
                stream = self.stream
                if not stream or stream.state != "streaming":
                    continue
                try:
                    stream.step(16)
                    self.display_ready.set()
                except (OSError, ValueError) as exc:
                    self.error = "Sampling stopped: " + (str(exc) if isinstance(exc, ValueError) else "storage failure")
                    try:
                        stream.stop()
                    except (OSError, ValueError):
                        pass

    def _display(self):
        while not self.shutdown_event.is_set():
            if not self.display_ready.wait(0.1):
                continue
            self.display_ready.clear()
            with self.producer_lock:
                stream, history = self.stream, self.history
                subscription = self.batch_subscription if stream else None
            if subscription is None:
                continue
            for _ in range(8):
                try:
                    batch = subscription.frames.get_nowait()
                except Empty:
                    break
                history.append([
                    (index, stream.t0_ns + index * stream.period_ns, row)
                    for index, row in enumerate(batch.rows, batch.first)
                ])
            if not subscription.frames.empty():
                self.display_ready.set()

    def live_frame(self):
        with self.producer_lock:
            stream, history = self.stream, self.history
        sequence, samples = history.snapshot()
        channels = tuple(channel[0] for channel in self.source.channels)
        return self.frames.frame(stream.id, sequence, channels, samples) if stream else None

    def exact_live(self, index):
        return self.history.exact(index)

    def live_samples(self, first, count, channel_ids):
        """Raw values still held in the display history. Bounded by WINDOW."""
        if not 1 <= count <= WINDOW:
            raise ValueError("统计窗口超出支持范围")
        available = [channel[0] for channel in self.source.channels]
        channels = channel_ids.split(",") if channel_ids else available
        if len(set(channels)) != len(channels) or any(channel not in available for channel in channels):
            raise ValueError("未知或重复的通道")
        positions = [available.index(channel) for channel in channels]
        _sequence, samples = self.history.snapshot()
        by_index = {index: row for index, _time, row in samples}
        rows = []
        for index in range(first, first + count):
            row = by_index.get(index)
            if row is None:
                rows.append(tuple((0.0, 1) for _position in positions))
            else:
                rows.append(tuple(row[position] for position in positions))
        with self.producer_lock:
            stream = self.stream
        if stream is not None:
            time_base = {"t0_ns": stream.t0_ns, "period_ns": stream.period_ns}
        elif len(samples) >= 2 and samples[1][0] != samples[0][0]:
            period = (samples[1][1] - samples[0][1]) / (samples[1][0] - samples[0][0])
            time_base = {"t0_ns": samples[0][1] - samples[0][0] * period, "period_ns": period}
        else:
            time_base = {"t0_ns": 0, "period_ns": 1_000_000}
        return channels, time_base, rows

    def datasets(self):
        return self.store.list_datasets()

    def replay_metadata(self, dataset_id):
        replay = self._replay(dataset_id)
        manifest = replay.manifest
        return {
            "dataset_id": dataset_id, "first": replay.first, "end": replay.end,
            "rate_hz": manifest["sampling"]["rate_hz"],
            "channels": manifest["channels"],
        }

    def _replay(self, dataset_id):
        with self.replay_lock:
            if self.replay is None or self.replay.manifest["dataset_id"] != dataset_id:
                self.replay = self.store.open_replay(dataset_id)
            return self.replay

    def replay_frame(self, dataset_id, first, count):
        replay = self._replay(dataset_id)
        if not 1 <= count <= WINDOW or not replay.first <= first < replay.end:
            raise ValueError("回放窗口超出支持范围")
        samples = tuple(replay.samples(first, count))
        channels = tuple(channel["channel_id"] for channel in replay.manifest["channels"])
        return self.frames.frame(replay.manifest["experiment_run_id"], first, channels, samples)

    def replay_samples(self, dataset_id, first, count, channel_ids):
        replay = self._replay(dataset_id)
        if not 1 <= count <= WINDOW or not replay.first <= first < replay.end:
            raise ValueError("回放窗口超出支持范围")
        available = [channel["channel_id"] for channel in replay.manifest["channels"]]
        channels = channel_ids.split(",") if channel_ids else available
        if len(set(channels)) != len(channels) or any(channel not in available for channel in channels):
            raise ValueError("未知或重复的通道")
        positions = [available.index(channel) for channel in channels]
        rows = [(index, time, tuple(row[position] for position in positions))
                for index, time, row in replay.samples(first, count)]
        return channels, replay.manifest["time_base"], rows

    def exact_replay(self, dataset_id, index):
        replay = self._replay(dataset_id)
        return next(replay.samples(index, 1), None) if replay.first <= index < replay.end else None

    def close(self):
        self.shutdown_event.set()
        self.display_ready.set()
        self.sampling.join()
        self.display.join()
        self.jobs.close()
        with self.commands:
            self._stop_stream()
