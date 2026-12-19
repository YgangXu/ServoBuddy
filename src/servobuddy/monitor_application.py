"""Application use cases for a single local Monitor workspace."""

import base64
import time
from pathlib import Path
from queue import Empty
from threading import Event, Lock, Thread
from uuid import NAMESPACE_URL, uuid5

from .analysis_job import AnalysisJobs
from .analysis_workbench import AnalysisWorkbench
from .data_engine import Simulator, Stream
from .dataset import DatasetStore, _dataset_label
from .display import DisplayHistory, FrameBuffers, WINDOW
from .probe_source import (
    FIRMWARE_NAME, ProbeSource, flash_download, flash_erase, parse_address, parse_sample_vars,
    reader_for, validate_probe,
)
from .sampling_rate import MovingAverage
from .var_value import raw_from_double, transform_log

MIN_RATE_HZ = 1
MAX_RATE_HZ = 1_000_000
MIN_POINTS = 100
MAX_POINTS = 20_000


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
        self.probe_clock = False
        self.rate_hz = 1000
        self.sampling_hz = 0.0
        self.period_filter = MovingAverage(1000)
        self.sample_clock = 0.0
        self.last_period = 0.0
        self.max_points = WINDOW
        self.sample_log = None
        self.log_columns = []
        self.log_views = []
        self.history = DisplayHistory()
        self.history_channels = ()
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
        if isinstance(self.source, ProbeSource):
            return [{
                "id": item["id"], "name": item["name"], "unit": item.get("unit") or "",
                "source": self.source.probe_kind, "address": item["address_text"], "type": item["type"],
            } for item in self.source.variables]
        return [{
            "id": id_, "name": name, "unit": unit, "source": "Simulator",
            "address": "0x" + format(0x20001000 + index * 4, "x"), "type": "float",
        } for index, (id_, name, unit) in enumerate(self.source.channels)]

    def status(self):
        stream = self.stream
        queue = stream.recording if stream else None
        return {
            "project_id": self.project_id, "source_id": self.source.id,
            "connected": self.connected, "stream_id": stream.id if stream else None,
            "stream": stream.state if stream else "stopped", "rate_hz": self.rate_hz,
            "sampling_hz": self.sampling_hz,
            "max_points": self.max_points,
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

    def start_stream(self, options=None):
        options = options or {}
        with self.commands, self.producer_lock:
            if not self.connected:
                raise ValueError("请先连接模拟器")
            if self.stream and self.stream.state == "streaming":
                return
            rate = options.get("rate_hz", self.rate_hz)
            points = options.get("max_points", self.max_points)
            if not isinstance(rate, (int, float)) or isinstance(rate, bool):
                raise ValueError("采样率无效")
            if not isinstance(points, int) or isinstance(points, bool):
                raise ValueError("Max points 无效")
            rate = int(rate)
            if not MIN_RATE_HZ <= rate <= MAX_RATE_HZ:
                raise ValueError("采样率超出范围")
            if not MIN_POINTS <= points <= MAX_POINTS:
                raise ValueError("Max points 超出范围")
            self.rate_hz = rate
            self._restore_simulator()
            try:
                if options.get("probe") is not None:
                    self._activate_probe(options)
                log = self._open_log(options) if options.get("log") else None
            except ValueError as exc:
                self.error = str(exc)
                self._restore_simulator()
                raise
            period_ns = max(1, round(1_000_000_000 / rate))
            stream = Stream(self.source, self.project_id, period_ns=period_ns)
            self.history = DisplayHistory(points)
            self.batch_subscription = stream.subscribe_batches(capacity=8)
            try:
                stream.start()
            except ValueError as exc:
                self.error = str(exc)
                if log:
                    log.close()
                self._restore_simulator()
                raise
            self.stream = stream
            self.history_channels = tuple(channel[0] for channel in self.source.channels)
            self.probe_clock = isinstance(self.source, ProbeSource) and self.source.mode == "HSS"
            self.rate_hz = rate
            self.max_points = points
            self.sample_log = log
            self.error = None
            self.period_filter = MovingAverage(1000)
            self.sample_clock = time.monotonic()
            self.last_period = 0.0
            self.sampling_hz = 0.0

    def _activate_probe(self, options):
        settings = validate_probe(options.get("probe"))
        variables = parse_sample_vars(options.get("sample_vars"))
        reader = reader_for(settings)
        reader.open(settings)
        self.source = ProbeSource(reader, variables, settings["kind"], settings["mode"], self.rate_hz)

    def _restore_simulator(self):
        source = self.source
        if isinstance(source, ProbeSource):
            source.stop()
        if not isinstance(self.source, Simulator):
            self.source = Simulator()

    def _open_log(self, options):
        directory = options.get("log_directory") or "logs"
        if not isinstance(directory, str) or not directory.strip() or len(directory) > 512:
            raise ValueError("日志目录无效")
        root = self.store.workspace
        target = (root / directory).resolve() if not Path(directory).is_absolute() else Path(directory).resolve()
        if target != root and root not in target.parents:
            raise ValueError("日志目录必须位于工作区内")
        target.mkdir(parents=True, exist_ok=True)
        path = target / "logfile.csv"
        handle = path.open("w", encoding="utf-8", newline="")
        columns = options.get("log_columns")
        index = {}
        for position, (channel_id, channel_name, _unit) in enumerate(self.source.channels):
            index[channel_id] = position
            index[channel_name] = position
        if columns is None:
            self.log_columns = [(name, position) for position, (_id, name, _unit) in enumerate(self.source.channels)]
        else:
            if not isinstance(columns, list) or len(columns) > 500:
                handle.close()
                raise ValueError("日志序列无效")
            parsed = []
            for item in columns:
                if not isinstance(item, dict):
                    handle.close()
                    raise ValueError("日志序列无效")
                name = item.get("name")
                channel_id = item.get("channel_id") or ""
                if not isinstance(name, str) or not name.strip() or len(name) > 128 or not isinstance(channel_id, str):
                    handle.close()
                    raise ValueError("日志序列无效")
                parsed.append((name, index.get(channel_id)))
            self.log_columns = parsed
        views = options.get("log_views")
        if views is None:
            self.log_views = []
        else:
            if not isinstance(views, list) or len(views) != len(self.log_columns):
                handle.close()
                raise ValueError("日志解释无效")
            parsed_views = []
            for item in views:
                if not isinstance(item, dict):
                    handle.close()
                    raise ValueError("日志解释无效")
                parsed_views.append({
                    "id": item.get("id") if isinstance(item.get("id"), str) else "",
                    "name": item.get("name") if isinstance(item.get("name"), str) else "",
                    "type": item.get("type") if isinstance(item.get("type"), str) else "float",
                    "config": item.get("config") if isinstance(item.get("config"), dict) else {},
                })
            self.log_views = parsed_views
        handle.write("time," + "".join(name + "," for name, _position in self.log_columns) + "\n")
        return handle

    def _stop_stream(self):
        with self.producer_lock:
            stream = self.stream
            recording = None
            end = 0
            if stream and stream.state == "streaming":
                recording, stream.recording = stream.recording, None
                end = stream.next_index
                stream.stop()
            elif not stream and self.sample_log is None:
                self._restore_simulator()
                return
            log, self.sample_log = self.sample_log, None
            self.log_views = []
            self._restore_simulator()
        if log:
            log.close()
        if recording:
            recording.finish(end)

    def stop_stream(self, stream_id):
        with self.commands:
            if not self.stream or self.stream.id != stream_id:
                raise LookupError("Stream unavailable")
            self._stop_stream()

    def write_series(self, body):
        with self.commands, self.producer_lock:
            source = self.source
            stream = self.stream
            if stream is None or stream.state != "streaming":
                raise ValueError("Write requires RUNNING")
            address_text = body.get("address") if isinstance(body.get("address"), str) else ""
            address = parse_address(address_text)
            config = body.get("config") if isinstance(body.get("config"), dict) else {}
            if isinstance(source, Simulator) and source.running:
                match = next((item for item in self.variables() if parse_address(item["address"]) == address), None)
                if match is None:
                    raise ValueError("Write address is not being sampled")
                source.write(match["id"], body.get("value"))
                return {"written": True, "address": match["address"], "size": 4}
            if not isinstance(source, ProbeSource) or not source.running:
                raise ValueError("Write requires RUNNING")
            match = next((item for item in source.variables if int(item["address"]) == address), None)
            if match is None:
                raise ValueError("Write address is not being sampled")
            payload = raw_from_double(
                body.get("value"), match.get("type") or "uint32_t", int(match["size"]),
                config, body.get("base", 1),
            )
            writer = getattr(source.reader, "write", None)
            if writer is None:
                raise ValueError("Probe cannot write memory")
            writer(address, payload)
            return {"written": True, "address": match["address_text"], "size": int(match["size"])}

    def erase_flash(self, body):
        with self.commands:
            if self.stream and self.stream.state == "streaming":
                raise ValueError("Stop acquisition before erase or download")
            return flash_erase(body.get("probe"))

    def download_flash(self, body):
        with self.commands:
            if self.stream and self.stream.state == "streaming":
                raise ValueError("Stop acquisition before erase or download")
            name = body.get("name")
            encoded = body.get("content_base64")
            if not isinstance(name, str) or not FIRMWARE_NAME.fullmatch(name):
                raise ValueError("固件文件名无效")
            if Path(name).suffix.lower() not in {".bin", ".hex", ".ihex", ".elf"}:
                raise ValueError("固件文件无效")
            if not isinstance(encoded, str) or not encoded:
                raise ValueError("固件内容无效")
            try:
                payload = base64.b64decode(encoded, validate=True)
            except (ValueError, TypeError) as exc:
                raise ValueError("固件内容无效") from exc
            if not payload or len(payload) > 16 * 1024 * 1024:
                raise ValueError("固件大小无效")
            address_text = body.get("address") or "0x08000000"
            address = parse_address(address_text if isinstance(address_text, str) else "")
            root = self.store.workspace.resolve()
            folder = (root / "firmware").resolve()
            if folder != root and root not in folder.parents:
                raise ValueError("固件目录必须位于工作区内")
            folder.mkdir(parents=True, exist_ok=True)
            target = (folder / name).resolve()
            if target.parent != folder:
                raise ValueError("固件路径无效")
            target.write_bytes(payload)
            return flash_download(body.get("probe"), target, address)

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
        last = time.monotonic()
        credit = 0.0
        while not self.shutdown_event.wait(0.016):
            with self.producer_lock:
                stream = self.stream
                if not stream or stream.state != "streaming":
                    last = time.monotonic()
                    credit = 0.0
                    continue
                if isinstance(self.source, ProbeSource) and self.source.mode == "HSS":
                    try:
                        batch = self.source.read_hss_batch(stream.id, stream.period_ns)
                        if batch:
                            from dataclasses import replace
                            for start in range(0, len(batch.rows), 1024):
                                times = None if batch.times_ns is None else batch.times_ns[start:start + 1024]
                                stream.submit(replace(
                                    batch, first=batch.first + start, rows=batch.rows[start:start + 1024],
                                    times_ns=times,
                                ))
                            self._note_samples(len(batch.rows))
                            self.display_ready.set()
                    except (OSError, ValueError) as exc:
                        self._sampling_failed(stream, exc)
                    continue
                now = time.monotonic()
                credit += (now - last) * self.rate_hz
                last = now
                count = int(credit)
                if count < 1:
                    continue
                credit -= count
                count = min(count, max(1, self.rate_hz))
                try:
                    stream.step(count)
                    self._note_samples(count)
                    self.display_ready.set()
                except (OSError, ValueError) as exc:
                    self._sampling_failed(stream, exc)

    def _note_samples(self, count):
        now = time.monotonic()
        period = now - self.sample_clock
        delta = (period - self.last_period) / max(1, count)
        self.last_period = period
        average = 0.0
        for _ in range(max(1, count)):
            average = self.period_filter.filter(delta)
        self.sampling_hz = (1.0 / average) if average > 0 else 0.0

    def _sampling_failed(self, stream, exc):
        reader = getattr(self.source, "reader", None)
        detail = reader.error if reader and reader.error else (
            str(exc) if isinstance(exc, ValueError) else "storage failure"
        )
        self.error = detail if isinstance(self.source, ProbeSource) else "Sampling stopped: " + detail
        try:
            stream.stop()
        except (OSError, ValueError):
            pass
        log, self.sample_log = self.sample_log, None
        self.log_views = []
        self._restore_simulator()
        if log:
            log.close()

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
                samples = []
                for offset, row in enumerate(batch.rows):
                    index = batch.first + offset
                    stamp = (
                        batch.times_ns[offset] if batch.times_ns is not None
                        else stream.t0_ns + index * stream.period_ns
                    )
                    samples.append((index, stamp, row))
                history.append(samples)
                log = self.sample_log
                if log:
                    for _index, stamp, row in samples:
                        raw = [
                            float(row[position][0]) if position is not None else None
                            for _name, position in self.log_columns
                        ]
                        shown = transform_log(self.log_views, raw) if self.log_views else raw
                        values = "".join(
                            (f"{float(value):.6f}," if value is not None else ",")
                            for value in shown
                        )
                        log.write(f"{stamp / 1e9:.6f},{values}\n")
            if not subscription.frames.empty():
                self.display_ready.set()

    def live_frame(self):
        with self.producer_lock:
            stream, history = self.stream, self.history
        sequence, samples = history.snapshot()
        channels = self.history_channels or tuple(channel[0] for channel in self.source.channels)
        frame = self.frames.frame(stream.id, sequence, channels, samples) if stream else None
        if frame and self.probe_clock:
            frame = {**frame, "sample_clock": "probe"}
        return frame

    def exact_live(self, index):
        return self.history.exact(index)

    def live_samples(self, first, count, channel_ids):
        """Raw values still held in the display history. Bounded by the ring."""
        if not 1 <= count <= self.history.capacity:
            raise ValueError("统计窗口超出支持范围")
        available = list(self.history_channels) or [channel[0] for channel in self.source.channels]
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
        if stream is not None and self.probe_clock and samples:
            span = max(1, samples[-1][0] - samples[0][0])
            period = max(1, round((samples[-1][1] - samples[0][1]) / span)) if len(samples) > 1 else stream.period_ns
            time_base = {"t0_ns": samples[0][1] - samples[0][0] * period, "period_ns": period}
        elif stream is not None:
            time_base = {"t0_ns": stream.t0_ns, "period_ns": stream.period_ns}
        elif len(samples) >= 2 and samples[1][0] != samples[0][0]:
            period = (samples[1][1] - samples[0][1]) / (samples[1][0] - samples[0][0])
            time_base = {"t0_ns": samples[0][1] - samples[0][0] * period, "period_ns": period}
        else:
            time_base = {"t0_ns": 0, "period_ns": 1_000_000}
        return channels, time_base, rows

    def live_times(self, first, count):
        if not 1 <= count <= self.history.capacity:
            raise ValueError("统计窗口超出支持范围")
        _sequence, samples = self.history.snapshot()
        by_index = {index: stamp for index, stamp, _row in samples}
        return [by_index.get(index) for index in range(first, first + count)]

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
