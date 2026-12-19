"""Read-only probe sampling. This module never writes target memory."""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import struct
import subprocess
import time
from pathlib import Path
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
    if not isinstance(items, list) or not items or len(items) > 500:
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
    if mode == "HSS":
        raise ValueError("HSS 尚未接入")
    if mode != "NORMAL":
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
    def __init__(self, memory):
        self.memory = {}
        for address, payload in (memory or {}).items():
            self.memory[int(str(address), 0)] = bytes.fromhex(str(payload))
        self.error = ""

    def open(self, settings):
        self.error = ""

    def close(self):
        return None

    def read(self, address, size):
        for start, payload in self.memory.items():
            offset = address - start
            if 0 <= offset and offset + size <= len(payload):
                return payload[offset:offset + size]
        self.error = f"read failed at 0x{address:x}"
        raise ValueError(self.error)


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
        self.error = ""

    def open(self, settings):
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
        if self.proc and self.proc.poll() is None and self.proc.stdin:
            try:
                self.proc.stdin.write("exit\n")
                self.proc.stdin.flush()
                self.proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                self.proc.kill()
        self.proc = None

    def read(self, address, size):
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


def reader_for(settings):
    fake = fake_probe()
    if fake and settings.get("serial") == str(fake.get("serial")):
        if fake.get("kind", "STLINK") != settings.get("kind"):
            raise ValueError("假探针类型不匹配")
        return FakeReader(fake.get("memory") or {})
    if settings.get("kind") == "JLINK":
        return JLinkReader()
    return OpenOcdReader()


class ProbeSource:
    version = "probe-readonly-v0"
    clock_domain = "probe"

    def __init__(self, reader, variables, kind):
        self.reader = reader
        self.variables = tuple(variables)
        self.probe_kind = kind
        self.channels = tuple((item["id"], item["name"], item.get("unit") or "") for item in self.variables)
        self.id = str(uuid5(NAMESPACE_URL, "servobuddy:probe:" + kind + ":" + ",".join(item["id"] for item in self.variables)))
        self.running = False
        self.index = 0

    def start(self):
        if self.running:
            raise ValueError("Probe source is already running")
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
