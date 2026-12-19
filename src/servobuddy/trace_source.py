"""Read-only SWO sources for Trace Viewer."""

from __future__ import annotations

import time

from .jlink_dll import SWO_CMD_FLUSH, SWO_CMD_STOP, SWO_IF_UART, connect, load_library
from .probe_source import fake_probe
from .swo_decode import encode_sources
from . import stlink_dll


class FakeTraceReader:
    def __init__(self, options):
        self.options = options
        self.error = ""
        self.running = False
        self.step = 0
        self.last = 0.0

    def start(self, settings, core_hz, prescaler, mask, should_reset):
        if self.options.get("swo") is False:
            self.error = "Trace probe not found!"
            raise ValueError(self.error)
        self.running = True
        self.step = 0
        self.last = time.monotonic()
        self.error = ""

    def stop(self):
        self.running = False

    def read(self, size):
        if not self.running:
            return b""
        now = time.monotonic()
        if now - self.last < 0.01:
            return b""
        self.last = now
        channels = self.options.get("swo_channels") or {"0": 42}
        values = []
        for key, series in channels.items():
            channel = int(key)
            if isinstance(series, list) and series:
                value = series[self.step % len(series)]
            else:
                value = series
            values.append((channel, value))
        self.step += 1
        return encode_sources(values, timestamp=1)


class JLinkTraceReader:
    def __init__(self):
        self.library = None
        self.error = ""

    def start(self, settings, core_hz, prescaler, mask, should_reset):
        self.library = load_library()
        if self.library is None:
            self.error = "J-Link library not installed"
            raise ValueError(self.error)
        try:
            connect(self.library, settings["serial"], settings["swd_khz"], settings.get("target") or "")
            self.library.JLINKARM_SWO_Config(b"TSEnable=1")
            swo_hz = int(core_hz) // (int(prescaler) + 1)
            if self.library.JLINKARM_SWO_EnableTarget(int(core_hz), swo_hz, SWO_IF_UART, int(mask)) != 0:
                raise ValueError("Trace probe not found!")
        except ValueError as exc:
            self.error = str(exc)
            self.stop()
            raise
        self.error = ""

    def stop(self):
        if self.library is None:
            return
        try:
            self.library.JLINKARM_SWO_Control(SWO_CMD_STOP, None)
            self.library.JLINKARM_Close()
        except OSError:
            pass
        self.library = None

    def read(self, size):
        import ctypes
        if self.library is None:
            self.error = "Trace probe critical error!"
            raise ValueError(self.error)
        buffer = ctypes.create_string_buffer(size)
        count = ctypes.c_uint32(size)
        self.library.JLINKARM_SWO_Read(buffer, 0, ctypes.byref(count))
        flush = ctypes.c_uint32(count.value)
        self.library.JLINKARM_SWO_Control(SWO_CMD_FLUSH, ctypes.byref(flush))
        return buffer.raw[:count.value]


class StLinkTraceReader:
    def __init__(self):
        self.library = None
        self.handle = None
        self.error = ""

    def start(self, settings, core_hz, prescaler, mask, should_reset):
        self.library = stlink_dll.load_library()
        if self.library is None:
            self.error = "ST-LINK library not installed"
            raise ValueError(self.error)
        try:
            self.handle = stlink_dll.open_probe(self.library, settings["serial"], settings["swd_khz"])
            stlink_dll.start_trace(self.library, self.handle, core_hz, prescaler, mask, should_reset)
        except ValueError as exc:
            self.error = str(exc)
            self.stop()
            raise
        self.error = ""

    def stop(self):
        if self.library is not None and self.handle is not None:
            stlink_dll.stop_trace(self.library, self.handle)
        self.handle = None
        self.library = None

    def read(self, size):
        if self.library is None or self.handle is None:
            self.error = "Trace probe critical error!"
            raise ValueError(self.error)
        try:
            return stlink_dll.read_trace(self.library, self.handle, size)
        except ValueError as exc:
            self.error = str(exc)
            raise


def reader_for_trace(settings):
    fake = fake_probe()
    if fake and settings.get("serial") == str(fake.get("serial")):
        if fake.get("kind", "STLINK") != settings.get("kind"):
            raise ValueError("假探针类型不匹配")
        return FakeTraceReader(fake)
    if settings.get("kind") == "JLINK":
        return JLinkTraceReader()
    return StLinkTraceReader()
