"""ST-LINK library calls used only to read SWO. Trace setup writes debug registers."""

from __future__ import annotations

import ctypes
import ctypes.util
import os
import sys

UINFO = 50
CONNECT_HOT_PLUG = 0
RESET_SOFT = 2
RUN_NORMAL = 0
SERIAL_BUFFER = 25

DEMCR = 0xE000EDFC
DEMCR_TRCENA = 1 << 24
DHCSR = 0xE000EDF0
DHCSR_DEBUG = (0xA05F << 16) | 1 | 2
DWT_FUNCTION = (0xE0001028, 0xE0001038, 0xE0001048, 0xE0001058)
DWT_CTRL = 0xE0001000
DBGMCU_CR = 0xE0042004
DBGMCU_TRACE = (1 << 5)
TPI_CSPSR = 0xE0040004
TPI_ACPR = 0xE0040010
TPI_FFCR = 0xE0040304
TPI_SPPR = 0xE00400F0
ITM_LAR = 0xE0000FB0
ITM_TCR = 0xE0000E80
ITM_TER = 0xE0000E00
ITM_TPR = 0xE0000E40
ITM_LAR_KEY = 0xC5ACCE55
ITM_TCR_ON = (0x01 << 16) | (1 << 1) | 1


def library_path():
    if sys.platform.startswith("win"):
        names = ("stlink", "libstlink")
    elif sys.platform == "darwin":
        names = ("stlink",)
    else:
        names = ("stlink", "libstlink")
    for name in names:
        found = ctypes.util.find_library(name)
        if found:
            return found
    extras = []
    if sys.platform.startswith("win"):
        extras = ["stlink.dll", "libstlink.dll"]
    elif sys.platform == "darwin":
        extras = ["/usr/local/lib/libstlink.dylib", "/opt/homebrew/lib/libstlink.dylib"]
    else:
        extras = [
            "/usr/lib/x86_64-linux-gnu/libstlink.so.1",
            "/usr/lib/libstlink.so.1",
            "/usr/local/lib/libstlink.so",
        ]
    for path in extras:
        if path and os.path.isfile(path):
            return path
    return None


def _symbol(library, *names):
    for name in names:
        try:
            return getattr(library, name)
        except AttributeError:
            continue
    return None


def load_library():
    path = library_path()
    if not path:
        return None
    loader = ctypes.WinDLL if sys.platform.startswith("win") else ctypes.CDLL
    library = loader(path)
    library.stlink_open_usb.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_char_p, ctypes.c_int32]
    library.stlink_open_usb.restype = ctypes.c_void_p
    library.stlink_close.argtypes = [ctypes.c_void_p]
    library.stlink_close.restype = None
    library.stlink_exit_debug_mode.argtypes = [ctypes.c_void_p]
    library.stlink_exit_debug_mode.restype = ctypes.c_int32
    library.stlink_reset.argtypes = [ctypes.c_void_p, ctypes.c_int]
    library.stlink_reset.restype = ctypes.c_int32
    library.stlink_run.argtypes = [ctypes.c_void_p, ctypes.c_int]
    library.stlink_run.restype = ctypes.c_int32
    library.stlink_write_debug32.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32]
    library.stlink_write_debug32.restype = ctypes.c_int32
    enable = _symbol(library, "stlink_trace_enable", "_stlink_usb_enable_trace")
    disable = _symbol(library, "stlink_trace_disable", "_stlink_usb_disable_trace")
    read = _symbol(library, "stlink_trace_read", "_stlink_usb_read_trace")
    if enable is None or disable is None or read is None:
        return None
    enable.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    enable.restype = ctypes.c_int32
    disable.argtypes = [ctypes.c_void_p]
    disable.restype = ctypes.c_int32
    read.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32]
    read.restype = ctypes.c_int32
    library.trace_enable = enable
    library.trace_disable = disable
    library.trace_read = read
    return library


def open_probe(library, serial, speed_khz):
    handle = library.stlink_open_usb(UINFO, CONNECT_HOT_PLUG, serial.encode("ascii"), int(speed_khz))
    if not handle:
        raise ValueError("Trace probe not found!")
    return handle


def start_trace(library, handle, core_hz, prescaler, mask, should_reset):
    if should_reset and library.stlink_reset(handle, RESET_SOFT) < 0:
        raise ValueError("Trace probe not found!")
    write = library.stlink_write_debug32
    write(handle, DEMCR, DEMCR_TRCENA)
    write(handle, DHCSR, DHCSR_DEBUG)
    for address in DWT_FUNCTION:
        write(handle, address, 0)
    write(handle, DWT_CTRL, 0)
    write(handle, DBGMCU_CR, DBGMCU_TRACE)
    trace_hz = int(core_hz) // (int(prescaler) + 1)
    if library.trace_enable(handle, trace_hz) != 0:
        raise ValueError("Unable to turn on tracing in stlink")
    write(handle, TPI_CSPSR, 1)
    write(handle, TPI_ACPR, int(prescaler))
    write(handle, TPI_FFCR, 1 << 8)
    write(handle, TPI_SPPR, 2)
    write(handle, ITM_LAR, ITM_LAR_KEY)
    write(handle, ITM_TCR, ITM_TCR_ON)
    write(handle, ITM_TER, int(mask))
    write(handle, ITM_TPR, 0x000F)
    if library.stlink_run(handle, RUN_NORMAL) != 0:
        raise ValueError("Unable to run target device")


def stop_trace(library, handle):
    if not handle:
        return
    try:
        library.stlink_exit_debug_mode(handle)
        library.trace_disable(handle)
        library.stlink_close(handle)
    except OSError:
        pass


def read_trace(library, handle, size):
    buffer = ctypes.create_string_buffer(size)
    count = library.trace_read(handle, buffer, size)
    if count < 0:
        raise ValueError("Trace probe critical error!")
    return buffer.raw[:count]
