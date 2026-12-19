"""Probe sampling, memory writes, and flash erase/download."""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import struct
import subprocess
import tempfile
import time
from pathlib import Path
from threading import RLock
from uuid import NAMESPACE_URL, uuid5

from .data_engine import Batch
from .dataset import utc_now

SERIAL = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
TARGET = re.compile(r"^[A-Za-z0-9._+-]{1,64}$")
CHANNEL = re.compile(r"^[^,\x00-\x1f]{1,160}$")
ADDRESS = re.compile(r"^(?:0x[0-9A-Fa-f]+|[0-9]+)$")
SIZES = {1, 2, 4}


def fake_probe():
    path = os.environ.get("SERVOBUDDY_FAKE_PROBE")
    if not path:
        return None
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not data.get("serial"):
        raise ValueError("假探针配置无效")
    return data


def parse_address(text):
    if not isinstance(text, str) or not ADDRESS.fullmatch(text.strip()):
        raise ValueError("采样地址无效")
    return int(text.strip(), 0)


def parse_sample_vars(items):
    if not isinstance(items, list) or len(items) > 500:
        raise ValueError("没有可采样的变量")
    parsed = []
    seen = set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("采样变量无效")
        channel_id = item.get("id")
        name = item.get("name")
        kind = item.get("type") or "uint32_t"
        size = item.get("size")
        if (
            not isinstance(channel_id, str) or not CHANNEL.fullmatch(channel_id) or channel_id in seen
            or not isinstance(name, str) or not name.strip() or len(name) > 128
            or not isinstance(kind, str) or len(kind) > 32
            or size not in SIZES
        ):
            raise ValueError("采样变量无效")
        seen.add(channel_id)
        parsed.append({
            "id": channel_id,
            "name": name.strip(),
            "unit": item.get("unit") if isinstance(item.get("unit"), str) else "",
            "address": parse_address(item.get("address")),
            "address_text": item.get("address").strip(),
            "size": size,
            "type": kind,
        })
    return parsed


def validate_probe(settings):
    if not isinstance(settings, dict):
        raise ValueError("探针设置无效")
    kind = settings.get("kind")
    serial = settings.get("serial")
    mode = settings.get("mode") or "NORMAL"
    speed = settings.get("swd_khz", 1000)
    target = settings.get("target") or ""
    if kind not in ("STLINK", "JLINK"):
        raise ValueError("未知探针类型")
    if not isinstance(serial, str) or not SERIAL.fullmatch(serial):
        raise ValueError("探针序列号无效")
    if mode == "HSS" and kind != "JLINK":
        raise ValueError("HSS requires J-LINK")
    if mode not in ("NORMAL", "HSS"):
        raise ValueError("探针模式无效")
    if not isinstance(speed, int) or isinstance(speed, bool) or not 1 <= speed <= 50000:
        raise ValueError("SWD speed 无效")
    if target and (not isinstance(target, str) or not TARGET.fullmatch(target)):
        raise ValueError("目标名无效")
    return {"kind": kind, "serial": serial, "mode": mode, "swd_khz": speed, "target": target}


def decode_sample(payload, kind):
    kind = "float" if kind in ("float", "f32") else kind
    if kind == "float":
        return struct.unpack("<f", payload[:4])[0]
    raw = int.from_bytes(payload, "little", signed=False)
    if kind == "int8_t":
        return raw - 256 if raw >= 128 else raw
    if kind == "int16_t":
        return raw - 65536 if raw >= 32768 else raw
    if kind == "int32_t":
        return raw - 0x100000000 if raw >= 0x80000000 else raw
    return raw


class FakeReader:
    def __init__(self, memory, options=None):
        self.memory = {}
        for address, payload in (memory or {}).items():
            self.memory[int(str(address), 0)] = bytes.fromhex(str(payload))
        self.options = options or {}
        self.error = ""
        self.hss = False
        self.hss_rate = 1
        self.hss_last = 0.0
        self.hss_stamp = 0
        self.empty = 0
        self.threshold = 1
        self.lock = RLock()
        self.flash = b""
        self.erased = False

    def open(self, settings):
        self.error = ""

    def close(self):
        self.hss = False

    def start_hss(self, variables, rate_hz):
        if self.options.get("hss") is False:
            self.error = "Target does not support HSS mode!"
            raise ValueError(self.error)
        self.hss = True
        self.hss_rate = max(1, int(rate_hz))
        self.hss_last = time.monotonic()
        self.hss_stamp = 0
        self.empty = 0
        override = self.options.get("hss_threshold")
        self.threshold = int(override) if isinstance(override, int) and override > 0 else max(
            1, int(1.0 / (1e-6 * self.hss_rate) * 1_000_000)
        )
        self.variables = tuple(variables)

    def read_hss(self, variables):
        if not self.hss:
            self.error = "Error reading HSS data!"
            raise ValueError(self.error)
        if self.options.get("hss_fail"):
            self.empty += 1
            if self.empty > self.threshold:
                self.error = "Error reading HSS data!"
                raise ValueError(self.error)
            return []
        now = time.monotonic()
        due = int((now - self.hss_last) * self.hss_rate)
        if due < 1:
            return []
        due = min(due, 1024)
        self.hss_last += due / self.hss_rate
        self.empty = 0
        period = self.options.get("hss_period_us")
        step = int(period) if isinstance(period, int) and period > 0 else max(1, int(1_000_000 / self.hss_rate))
        entries = []
        for _ in range(due):
            entry = {}
            for item in variables:
                entry[int(item["address"])] = self.read(int(item["address"]), int(item["size"]))
            entries.append((self.hss_stamp, entry))
            self.hss_stamp = (self.hss_stamp + step) & 0xFFFFFFFF
        return entries

    def read(self, address, size):
        with self.lock:
            for start, payload in self.memory.items():
                offset = address - start
                if 0 <= offset and offset + size <= len(payload):
                    return payload[offset:offset + size]
            self.error = f"read failed at 0x{address:x}"
            raise ValueError(self.error)

    def write(self, address, payload):
        payload = bytes(payload)
        with self.lock:
            for start, existing in list(self.memory.items()):
                offset = address - start
                if 0 <= offset and offset + len(payload) <= len(existing):
                    updated = bytearray(existing)
                    updated[offset:offset + len(payload)] = payload
                    self.memory[start] = bytes(updated)
                    self.error = ""
                    return
            self.memory[int(address)] = payload
            self.error = ""

    def erase(self):
        with self.lock:
            self.flash = b""
            self.erased = True
            self.error = ""

    def download(self, payload, address):
        with self.lock:
            self.flash = bytes(payload)
            self.flash_address = int(address)
            self.erased = False
            self.error = ""


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _strip_telnet(data):
    cleaned = bytearray()
    index = 0
    while index < len(data):
        if data[index] == 255 and index + 1 < len(data):
            command = data[index + 1]
            index += 3 if command in (251, 252, 253, 254) and index + 2 < len(data) else 2
            continue
        cleaned.append(data[index])
        index += 1
    return bytes(cleaned)


class OpenOcdReader:
    def __init__(self):
        self.proc = None
        self.sock = None
        self.error = ""
        self.port = 0
        self.lock = RLock()

    def open(self, settings):
        binary = shutil.which("openocd")
        if not binary:
            self.error = "OpenOCD not installed"
            raise ValueError(self.error)
        self.port = _free_port()
        config = Path(__file__).with_name("openocd_cortex_m.cfg")
        command = [
            binary, "-f", "interface/stlink.cfg",
            "-c", "transport select swd",
            "-c", f"adapter speed {int(settings['swd_khz'])}",
            "-c", f"telnet_port {self.port}",
            "-c", "gdb_port disabled",
            "-c", "tcl_port disabled",
        ]
        if settings.get("serial"):
            command += ["-c", f"adapter serial {settings['serial']}"]
        command += ["-f", str(config), "-c", "init"]
        self.proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                output = self.proc.stdout.read() if self.proc.stdout else ""
                lines = [line.strip() for line in output.splitlines() if line.strip()]
                self.error = lines[-1] if lines else "ST-LINK connect failed"
                raise ValueError(self.error)
            try:
                self.sock = socket.create_connection(("127.0.0.1", self.port), timeout=0.4)
                self.sock.settimeout(2)
                self._read_until_prompt()
                self.error = ""
                return
            except OSError:
                self.close_socket()
                time.sleep(0.1)
        self.close()
        self.error = "ST-LINK connect timed out"
        raise ValueError(self.error)

    def close_socket(self):
        if self.sock:
            try:
                self.sock.close()
            except OSError:
                pass
        self.sock = None

    def close(self):
        self.close_socket()
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None

    def read(self, address, size):
        width = {1: "mdb", 2: "mdh", 4: "mdw"}.get(size)
        if not width:
            self.error = "unsupported sample size"
            raise ValueError(self.error)
        with self.lock:
            try:
                reply = self._command(f"{width} 0x{address:x} 1")
            except OSError as exc:
                self.error = "memory read failed"
                raise ValueError(self.error) from exc
            tokens = reply.replace(":", " ").split()
            hexes = [token for token in tokens if re.fullmatch(r"[0-9A-Fa-f]+", token)]
            if not hexes or "error" in reply.lower():
                self.error = reply.strip() or "memory read failed"
                raise ValueError(self.error)
            return int(hexes[-1], 16).to_bytes(size, "little")

    def write(self, address, payload):
        size = len(payload)
        width = {1: "mwb", 2: "mwh", 4: "mww"}.get(size)
        if not width:
            self.error = "unsupported sample size"
            raise ValueError(self.error)
        value = int.from_bytes(payload, "little")
        with self.lock:
            try:
                reply = self._command(f"{width} 0x{int(address):x} 0x{value:x}")
            except OSError as exc:
                self.error = "memory write failed"
                raise ValueError(self.error) from exc
            if "error" in reply.lower():
                self.error = reply.strip() or "memory write failed"
                raise ValueError(self.error)

    def _command(self, command):
        if not self.sock:
            self.error = "ST-LINK is not connected"
            raise ValueError(self.error)
        self.sock.sendall((command + "\n").encode())
        return self._read_until_prompt()

    def _read_until_prompt(self):
        chunks = bytearray()
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            piece = self.sock.recv(4096)
            if not piece:
                break
            chunks.extend(piece)
            text = _strip_telnet(bytes(chunks))
            if text.endswith(b"> "):
                return text.decode(errors="replace")
        self.error = "ST-LINK response timed out"
        raise ValueError(self.error)


class JLinkReader:
    def __init__(self):
        self.proc = None
        self.library = None
        self.hss = False
        self.variables = ()
        self.empty = 0
        self.threshold = 1
        self.error = ""
        self.lock = RLock()

    def open(self, settings):
        from .jlink_dll import connect, load_library
        self.library = load_library()
        if self.library is not None:
            try:
                connect(self.library, settings["serial"], settings["swd_khz"], settings.get("target") or "")
            except ValueError as exc:
                self.error = str(exc)
                raise
            self.error = ""
            return
        if settings.get("mode") == "HSS":
            self.error = "J-Link library not installed"
            raise ValueError(self.error)
        binary = shutil.which("JLinkExe") or shutil.which("JLinkExe.exe") or shutil.which("JLink")
        if not binary:
            self.error = "JLinkExe not installed"
            raise ValueError(self.error)
        command = [
            binary, "-NoGui", "1", "-If", "SWD",
            "-Speed", str(int(settings["swd_khz"])), "-AutoConnect", "1",
            "-SelectEmuBySN", settings["serial"],
        ]
        if settings.get("target"):
            command += ["-Device", settings["target"]]
        self.proc = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        self.error = ""

    def close(self):
        if self.library is not None:
            try:
                if self.hss:
                    self.library.JLINK_HSS_Stop()
                self.library.JLINKARM_Close()
            except OSError:
                pass
            self.hss = False
            self.library = None
        if self.proc and self.proc.poll() is None and self.proc.stdin:
            try:
                self.proc.stdin.write("exit\n")
                self.proc.stdin.flush()
                self.proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                self.proc.kill()
        self.proc = None

    def start_hss(self, variables, rate_hz):
        from .jlink_dll import HSS_FLAG_TIMESTAMP_US, HssBlock
        if self.library is None:
            self.error = "J-Link library not installed"
            raise ValueError(self.error)
        if len(variables) > 100:
            self.error = "Too many memory variables specified!"
            raise ValueError(self.error)
        blocks = (HssBlock * len(variables))()
        for index, item in enumerate(variables):
            blocks[index].Addr = int(item["address"])
            blocks[index].NumBytes = int(item["size"])
        rate = max(1, int(rate_hz))
        period_us = max(1, int(1_000_000 / rate))
        result = self.library.JLINK_HSS_Start(blocks, len(variables), period_us, HSS_FLAG_TIMESTAMP_US)
        self.threshold = max(1, int(1.0 / (1e-6 * rate) * 1_000_000))
        self.empty = 0
        self.variables = tuple(variables)
        if result >= 0:
            self.hss = True
            self.error = ""
            return
        self.close()
        if result == -3:
            self.error = "Too many memory variables specified!"
        elif result == -4:
            self.error = "Target does not support HSS mode!"
        else:
            self.error = "J-Link HSS is unavailable"
        raise ValueError(self.error)

    def read_hss(self, variables):
        import ctypes
        if not self.hss or self.library is None:
            self.error = "Error reading HSS data!"
            raise ValueError(self.error)
        raw = ctypes.create_string_buffer(16384)
        read_size = self.library.JLINK_HSS_Read(raw, 16384)
        if read_size <= 0:
            self.empty += 1
            if self.empty > self.threshold:
                self.error = "Error reading HSS data!"
                raise ValueError(self.error)
            return []
        self.empty = 0
        stride = 4 + sum(int(item["size"]) for item in variables)
        if stride <= 4 or read_size > 16384:
            self.error = "Error reading HSS data!"
            raise ValueError(self.error)
        entries = []
        payload = raw.raw[:read_size]
        for offset in range(0, read_size - stride + 1, stride):
            entry = {}
            cursor = offset + 4
            for item in variables:
                size = int(item["size"])
                entry[int(item["address"])] = payload[cursor:cursor + size]
                cursor += size
            entries.append((int.from_bytes(payload[offset:offset + 4], "little"), entry))
        if len(entries) > 2000:
            self.error = "HSS FIFO overflow!"
            raise ValueError(self.error)
        return entries

    def read(self, address, size):
        with self.lock:
            if self.library is not None:
                import ctypes
                payload = ctypes.create_string_buffer(size)
                if self.library.JLINKARM_ReadMemEx(int(address), int(size), payload, 0) < 0:
                    self.error = "J-Link memory read failed"
                    raise ValueError(self.error)
                return payload.raw[:size]
            if not self.proc or not self.proc.stdin or not self.proc.stdout or self.proc.poll() is not None:
                self.error = "Could not connect to the target!"
                raise ValueError(self.error)
            width = {1: "mem8", 2: "mem16", 4: "mem32"}[size]
            self.proc.stdin.write(f"{width} 0x{address:x} 1\n")
            self.proc.stdin.flush()
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                line = self.proc.stdout.readline()
                if not line:
                    break
                parts = line.replace("=", " ").split()
                if len(parts) >= 2 and parts[0].lower().startswith("0x"):
                    token = parts[-1]
                    if re.fullmatch(r"[0-9A-Fa-f]+", token):
                        return int(token, 16).to_bytes(size, "little")
            self.error = "J-Link memory read failed"
            raise ValueError(self.error)

    def write(self, address, payload):
        payload = bytes(payload)
        size = len(payload)
        if size not in SIZES:
            self.error = "unsupported sample size"
            raise ValueError(self.error)
        with self.lock:
            if self.library is not None:
                import ctypes
                buf = ctypes.create_string_buffer(payload, size)
                if self.library.JLINKARM_WriteMemEx(int(address), size, buf, 0) < 0:
                    self.error = "J-Link memory write failed"
                    raise ValueError(self.error)
                self.error = ""
                return
            if not self.proc or not self.proc.stdin or self.proc.poll() is not None:
                self.error = "Could not connect to the target!"
                raise ValueError(self.error)
            width = {1: "w1", 2: "w2", 4: "w4"}[size]
            value = int.from_bytes(payload, "little")
            self.proc.stdin.write(f"{width} 0x{int(address):x}, 0x{value:x}\n")
            self.proc.stdin.flush()
            self.error = ""


def reader_for(settings):
    fake = fake_probe()
    if fake and settings.get("serial") == str(fake.get("serial")):
        if fake.get("kind", "STLINK") != settings.get("kind"):
            raise ValueError("假探针类型不匹配")
        return FakeReader(fake.get("memory") or {}, fake)
    if settings.get("kind") == "JLINK":
        return JLinkReader()
    return OpenOcdReader()


FIRMWARE_NAME = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
FLASH_SUFFIXES = {".bin", ".hex", ".ihex", ".elf"}


def _run(command, timeout):
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("flash operation timed out") from exc
    except OSError as exc:
        raise ValueError(str(exc) or "flash operation failed") from exc
    if result.returncode != 0:
        lines = [line.strip() for line in (result.stderr or result.stdout or "").splitlines() if line.strip()]
        raise ValueError(lines[-1] if lines else "flash operation failed")
    return result


def _firmware_image(path):
    suffix = path.suffix.lower()
    if suffix not in FLASH_SUFFIXES:
        raise ValueError("固件文件无效")
    if suffix != ".elf":
        return path, suffix
    binary = shutil.which("objcopy") or shutil.which("arm-none-eabi-objcopy")
    if not binary:
        raise ValueError("objcopy not installed")
    converted = path.with_name(path.stem + ".flash.ihex")
    _run([binary, "-O", "ihex", str(path), str(converted)], 30)
    return converted, ".ihex"


def flash_erase(settings):
    settings = validate_probe(settings)
    fake = fake_probe()
    if fake and settings["serial"] == str(fake.get("serial")):
        if fake.get("kind", "STLINK") != settings["kind"]:
            raise ValueError("假探针类型不匹配")
        reader = FakeReader(fake.get("memory") or {}, fake)
        reader.erase()
        return {"ok": True, "action": "erase"}
    if settings["kind"] == "STLINK":
        binary = shutil.which("st-flash")
        if not binary:
            raise ValueError("st-flash not installed")
        _run([binary, "--freq", str(settings["swd_khz"]), "--serial", settings["serial"], "erase"], 120)
        return {"ok": True, "action": "erase"}
    _jlink_flash(settings, ["erase"])
    return {"ok": True, "action": "erase"}


def flash_download(settings, path, address):
    settings = validate_probe(settings)
    path = Path(path)
    fake = fake_probe()
    if fake and settings["serial"] == str(fake.get("serial")):
        if fake.get("kind", "STLINK") != settings["kind"]:
            raise ValueError("假探针类型不匹配")
        reader = FakeReader(fake.get("memory") or {}, fake)
        reader.download(path.read_bytes(), address)
        return {"ok": True, "action": "download", "bytes": path.stat().st_size}
    image, suffix = _firmware_image(path)
    if settings["kind"] == "STLINK":
        binary = shutil.which("st-flash")
        if not binary:
            raise ValueError("st-flash not installed")
        command = [binary, "--freq", str(settings["swd_khz"]), "--serial", settings["serial"]]
        if suffix in (".hex", ".ihex"):
            command += ["--format", "ihex", "write", str(image)]
        else:
            command += ["write", str(image), f"0x{int(address):x}"]
        _run(command, 180)
        return {"ok": True, "action": "download", "bytes": path.stat().st_size}
    line = f"loadfile {image}" if suffix != ".bin" else f"loadfile {image}, 0x{int(address):x}"
    _jlink_flash(settings, ["erase", line, "r", "g"])
    return {"ok": True, "action": "download", "bytes": path.stat().st_size}


def _jlink_flash(settings, lines):
    if not settings.get("target"):
        raise ValueError("Target name required")
    binary = shutil.which("JLinkExe") or shutil.which("JLinkExe.exe") or shutil.which("JLink")
    if not binary:
        raise ValueError("JLinkExe not installed")
    script = "\n".join([
        f"device {settings['target']}",
        "si SWD",
        f"speed {int(settings['swd_khz'])}",
        f"SelectEmuBySN {settings['serial']}",
        "connect",
        *lines,
        "exit",
        "",
    ])
    handle = tempfile.NamedTemporaryFile("w", suffix=".jlink", delete=False, encoding="utf-8")
    try:
        handle.write(script)
        handle.close()
        _run([
            binary, "-NoGui", "1", "-ExitOnError", "1",
            "-SelectEmuBySN", settings["serial"], "-CommanderScript", handle.name,
        ], 180)
    finally:
        Path(handle.name).unlink(missing_ok=True)


class ProbeSource:
    version = "probe-write-v0"
    clock_domain = "probe"

    def __init__(self, reader, variables, kind, mode="NORMAL", rate_hz=1000):
        self.reader = reader
        self.variables = tuple(variables)
        self.probe_kind = kind
        self.mode = mode
        self.rate_hz = rate_hz
        self.channels = tuple((item["id"], item["name"], item.get("unit") or "") for item in self.variables)
        self.id = str(uuid5(NAMESPACE_URL, "servobuddy:probe:" + kind + ":" + ",".join(item["id"] for item in self.variables)))
        self.running = False
        self.index = 0

    def start(self):
        if self.running:
            raise ValueError("Probe source is already running")
        if self.mode == "HSS":
            start = getattr(self.reader, "start_hss", None)
            if start is None:
                raise ValueError("HSS requires J-LINK")
            start(self.variables, self.rate_hz)
        self.running = True
        self.index = 0

    def stop(self):
        self.running = False
        self.reader.close()

    def read_batch(self, stream_id, period_ns, count):
        if not self.running or not 0 < count <= 1024:
            raise ValueError("Unavailable source or invalid batch size")
        first = self.index
        rows = []
        for _ in range(count):
            row = []
            for item in self.variables:
                payload = self.reader.read(int(item["address"]), int(item["size"]))
                value = float(decode_sample(payload, item.get("type") or "uint32_t"))
                row.append((value, 0))
            rows.append(tuple(row))
        self.index += count
        return Batch(
            stream_id, self.id, self.version, utc_now(), self.clock_domain, period_ns, first,
            tuple(channel[0] for channel in self.channels), tuple(rows),
        )

    def read_hss_batch(self, stream_id, period_ns):
        if not self.running or self.mode != "HSS":
            raise ValueError("Unavailable source or invalid batch size")
        entries = self.reader.read_hss(self.variables)
        if not entries:
            return None
        if len(entries) > 2000:
            self.reader.error = "HSS FIFO overflow!"
            raise ValueError(self.reader.error)
        first = self.index
        rows = []
        times = []
        for stamp, entry in entries:
            row = []
            for item in self.variables:
                payload = entry[int(item["address"])]
                value = float(decode_sample(payload, item.get("type") or "uint32_t"))
                row.append((value, 0))
            rows.append(tuple(row))
            times.append(int(stamp) * 1000)
        self.index += len(rows)
        return Batch(
            stream_id, self.id, self.version, utc_now(), self.clock_domain, period_ns, first,
            tuple(channel[0] for channel in self.channels), tuple(rows), tuple(times),
        )
