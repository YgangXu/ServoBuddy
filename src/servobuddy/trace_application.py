"""Trace Viewer acquisition. Separate from the Var Viewer monitor stream."""

from __future__ import annotations

import struct
from collections import deque
from pathlib import Path
from threading import Event, Lock, Thread

from .csv_log import csv_line, csv_number
from .probe_source import validate_probe
from .swo_decode import SwoDecoder
from .trace_source import reader_for_trace

CHANNELS = 10
DEFAULT_MAX_POINTS = 10000
VIEWPORT_ERRORS = 100
TYPES = {"uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"}


def _number(value, name, minimum, maximum):
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise ValueError(name + "无效")
    number = int(value)
    if not minimum <= number <= maximum:
        raise ValueError(name + "超出范围")
    return number


def interpret(raw, domain, kind):
    value = int(raw) & 0xFFFFFFFF
    if domain == "digital":
        return 1.0 if value == 0xAA else 0.0
    if kind == "uint8_t":
        return float(value & 0xFF)
    if kind == "int8_t":
        return float(struct.unpack("<b", bytes([value & 0xFF]))[0])
    if kind == "uint16_t":
        return float(value & 0xFFFF)
    if kind == "int16_t":
        return float(struct.unpack("<h", struct.pack("<H", value & 0xFFFF))[0])
    if kind == "int32_t":
        return float(struct.unpack("<i", struct.pack("<I", value))[0])
    if kind == "float":
        return float(struct.unpack("<f", struct.pack("<I", value))[0])
    return float(value)


class MarkerTimes:
    def __init__(self):
        self.times = deque()
        self.previous = 0

    def reset(self):
        self.times.clear()
        self.previous = 0

    def handle(self, time, oldest, total):
        if self.previous != total:
            self.times.append(time)
        while self.times and self.times[0] < oldest:
            self.times.popleft()
        self.previous = total

    def size(self):
        return len(self.times)


class TraceApplication:
    def __init__(self, workspace):
        self.workspace = Path(workspace).resolve()
        self.lock = Lock()
        self.stop_event = Event()
        self.reader = None
        self.thread = None
        self.decoder = SwoDecoder()
        self.state = "stopped"
        self.error = ""
        self.core_khz = 160000
        self.prescaler = 10
        self.trigger_channel = -1
        self.trigger_level = 0.9
        self.should_reset = False
        self.timeout = 2
        self.max_points = DEFAULT_MAX_POINTS
        self.enabled = [False] * CHANNELS
        self.views = [{"domain": "digital", "type": "uint32_t"} for _ in range(CHANNELS)]
        self.time = 0.0
        self.triggered = False
        self.after_trigger = 0
        self.series = [[] for _ in range(CHANNELS)]
        self.times = []
        self.error_frames = MarkerTimes()
        self.delayed3 = MarkerTimes()
        self.log = None

    def status(self):
        with self.lock:
            return self._status_locked()

    def _status_locked(self):
        indicators = dict(self.decoder.indicators)
        indicators["error_frames_in_view"] = self.error_frames.size()
        indicators["delayed_timestamp_3_in_view"] = self.delayed3.size()
        return {
            "state": self.state,
            "error": self.error,
            "indicators": indicators,
            "time": self.time,
            "channels": [
                {"id": index, "points": list(self.series[index])}
                for index in range(CHANNELS)
            ],
            "times": list(self.times),
            "error_times": list(self.error_frames.times),
            "delayed3_times": list(self.delayed3.times),
        }

    def start(self, options):
        options = options or {}
        settings = validate_probe(options.get("probe"))
        core_khz = _number(options.get("core_khz", 160000), "core frequency", 1, 10_000_000)
        prescaler = _number(options.get("prescaler", 10), "trace prescaler", 1, 1_000_000)
        timeout = _number(options.get("timeout", 2), "timeout", 1, 999999)
        max_points = _number(options.get("max_points", DEFAULT_MAX_POINTS), "max points", 100, 20000)
        trigger = options.get("trigger_channel", -1)
        if trigger not in range(-1, CHANNELS):
            raise ValueError("trigger channel无效")
        level = options.get("trigger_level", 0.9)
        if not isinstance(level, (int, float)) or isinstance(level, bool):
            raise ValueError("trigger level无效")
        enabled = options.get("channels")
        if not isinstance(enabled, list) or len(enabled) != CHANNELS:
            raise ValueError("通道无效")
        views = self._views(options.get("channel_views"))
        flags = [bool(flag) for flag in enabled]
        mask = 0
        for index, flag in enumerate(flags):
            if flag:
                mask |= 1 << index
        log = self._open_log(options, flags) if options.get("should_log") else None
        with self.lock:
            running = self.state == "running"
        if running:
            if log:
                log.close()
            return self.status()
        try:
            reader = reader_for_trace(settings)
            reader.start(settings, core_khz * 1000, prescaler, mask, bool(options.get("should_reset")))
        except Exception:
            if log:
                log.close()
            raise
        with self.lock:
            if self.state == "running":
                reader.stop()
                if log:
                    log.close()
                return self._status_locked()
            self._stop_locked()
            self.reader = reader
            self.decoder = SwoDecoder()
            self.core_khz = core_khz
            self.prescaler = prescaler
            self.trigger_channel = int(trigger)
            self.trigger_level = float(level)
            self.should_reset = bool(options.get("should_reset"))
            self.timeout = timeout
            self.max_points = max_points
            self.enabled = flags
            self.views = views
            self.time = 0.0
            self.triggered = trigger < 0
            self.after_trigger = 0
            self.series = [[] for _ in range(CHANNELS)]
            self.times = []
            self.error_frames.reset()
            self.delayed3.reset()
            self.log = log
            self.error = ""
            self.state = "running"
            self.stop_event.clear()
            self.thread = Thread(target=self._run, name="trace-swo", daemon=True)
            self.thread.start()
        return self.status()

    def stop(self):
        with self.lock:
            self._stop_locked()
            if self.state == "running":
                self.state = "stopped"
        return self.status()

    def _stop_locked(self):
        self.stop_event.set()
        reader, self.reader = self.reader, None
        thread, self.thread = self.thread, None
        log, self.log = self.log, None
        if reader:
            reader.stop()
        if thread and thread.is_alive():
            thread.join(timeout=1)
        if log:
            log.close()
        if self.state == "running":
            self.state = "stopped"

    def _fail(self, message):
        with self.lock:
            self.error = message
            self.state = "stopped"
            reader, self.reader = self.reader, None
            log, self.log = self.log, None
        if reader:
            reader.stop()
        if log:
            log.close()

    def _run(self):
        sleep_cycles = 0
        while not self.stop_event.wait(0.0001):
            reader = self.reader
            if reader is None:
                return
            try:
                payload = reader.read(4096)
            except (OSError, ValueError) as exc:
                detail = getattr(reader, "error", "") or str(exc)
                self._fail(detail)
                return
            with self.lock:
                timeout = self.timeout
            if timeout and sleep_cycles > timeout * 10000:
                self._fail("No trace registered for " + str(timeout) + "s!")
                return
            if not payload:
                sleep_cycles += 1
                continue
            sleep_cycles = 0
            entries = self.decoder.feed(payload)
            finished = False
            reader = None
            log = None
            with self.lock:
                if self.state != "running":
                    return
                self.decoder.indicators["sleep_cycles"] = sleep_cycles
                delayed = self.decoder.indicators["delayed_timestamp_3"]
                errors = self.decoder.indicators["error_frames_total"]
                for values, ticks in entries:
                    self.time += ticks / float(self.core_khz * 1000)
                    plotted = [
                        interpret(values[index], self.views[index]["domain"], self.views[index]["type"])
                        for index in range(CHANNELS)
                    ]
                    oldest = self.times[0] if self.times else self.time
                    self.error_frames.handle(self.time, oldest, errors)
                    self.delayed3.handle(self.time, oldest, delayed)
                    if (
                        not self.triggered
                        and self.trigger_channel >= 0
                        and self.enabled[self.trigger_channel]
                        and plotted[self.trigger_channel] > self.trigger_level
                    ):
                        self.triggered = True
                        self.after_trigger = 0
                    self.times.append(self.time)
                    row = []
                    for index in range(CHANNELS):
                        raw = values[index] if self.enabled[index] else None
                        self.series[index].append(raw)
                        if self.enabled[index]:
                            row.append(plotted[index])
                        if len(self.series[index]) > self.max_points:
                            self.series[index] = self.series[index][-self.max_points:]
                    if len(self.times) > self.max_points:
                        self.times = self.times[-self.max_points:]
                    if self.log:
                        self.log.write(
                            csv_line([csv_number(self.time), *[csv_number(value) for value in row]])
                        )
                    stop_reason = ""
                    if self.triggered and self.trigger_channel >= 0:
                        self.after_trigger += 1
                        if self.after_trigger >= int(self.max_points * 0.9):
                            stop_reason = "done"
                    if self.error_frames.size() > VIEWPORT_ERRORS:
                        stop_reason = "Too many error frames!"
                    elif self.delayed3.size() > VIEWPORT_ERRORS:
                        stop_reason = "Too many delayed timestamp 3 frames!"
                    if stop_reason:
                        if stop_reason != "done":
                            self.error = stop_reason
                        self.state = "stopped"
                        self.stop_event.set()
                        reader, self.reader = self.reader, None
                        log, self.log = self.log, None
                        finished = True
                        break
            if finished:
                if reader:
                    reader.stop()
                if log:
                    log.close()
                return

    def _views(self, items):
        if items is None:
            return [{"domain": "digital", "type": "uint32_t"} for _ in range(CHANNELS)]
        if not isinstance(items, list) or len(items) != CHANNELS:
            raise ValueError("通道无效")
        views = []
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("通道无效")
            domain = item.get("domain") or "digital"
            kind = item.get("type") or "float"
            if domain not in ("analog", "digital") or kind not in TYPES:
                raise ValueError("通道无效")
            views.append({"domain": domain, "type": kind})
        return views

    def _open_log(self, options, flags):
        directory = options.get("log_directory") or "logs"
        if not isinstance(directory, str) or not directory.strip() or len(directory) > 512:
            raise ValueError("日志目录无效")
        root = self.workspace
        target = (root / directory).resolve() if not Path(directory).is_absolute() else Path(directory).resolve()
        if target != root and root not in target.parents:
            raise ValueError("日志目录必须位于工作区内")
        target.mkdir(parents=True, exist_ok=True)
        handle = (target / "trace.csv").open("w", encoding="utf-8", newline="")
        names = [f"CH{index}" for index, flag in enumerate(flags) if flag]
        handle.write(csv_line(["time", *names]))
        return handle
