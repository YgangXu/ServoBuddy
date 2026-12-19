"""Read *.elf symbols with the saved GDB command. No shell, no target writes."""

from __future__ import annotations

import base64
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path

GDB_ERROR = "GDB executable error! Please check the GDB path in the acqusition settings!"
ELF_ERROR = "Update error. Please check the *.elf file path!"
MAX_ELF_BYTES = 64 * 1024 * 1024
MAX_OBJECTS = 2000
MAX_NAME = 256

_SHELL = set(";&|$`<>")
_UNSAFE_NAME = re.compile(r"[\r\n\"'\\]")
MAX_COMMAND = 512

_TRIVIAL = {
    "_Bool": "uint8_t", "bool": "uint8_t", "unsigned char": "uint8_t", "unsigned 8-bit": "uint8_t",
    "char": "int8_t", "signed char": "int8_t", "signed 8-bit": "int8_t",
    "unsigned short": "uint16_t", "unsigned 16-bit": "uint16_t", "unsigned short int": "uint16_t",
    "short unsigned int": "uint16_t",
    "short": "int16_t", "short int": "int16_t", "signed short": "int16_t", "signed 16-bit": "int16_t",
    "signed short int": "int16_t", "short signed int": "int16_t",
    "unsigned int": "uint32_t", "unsigned long": "uint32_t", "unsigned 32-bit": "uint32_t",
    "unsigned long int": "uint32_t", "long unsigned int": "uint32_t",
    "int": "int32_t", "long": "int32_t", "long int": "int32_t", "signed int": "int32_t",
    "signed long": "int32_t", "signed 32-bit": "int32_t", "signed long int": "int32_t",
    "long signed int": "int32_t",
    "float": "float",
}
_SIZE = {"uint8_t": 1, "int8_t": 1, "uint16_t": 2, "int16_t": 2, "uint32_t": 4, "int32_t": 4, "float": 4}


def read_symbols(command: str, elf: bytes, names: list[str] | None = None) -> dict:
    """Return MCUViewer-style objects from `info variables`, `ptype`, and `p /d &name`."""
    argv = _command_argv(command)
    _validate(argv)
    if not isinstance(elf, (bytes, bytearray)) or not elf or len(elf) > MAX_ELF_BYTES:
        raise ValueError(ELF_ERROR)
    if not elf.startswith(b"\x7fELF"):
        raise ValueError(ELF_ERROR)
    wanted = _clean_names(names)
    with tempfile.TemporaryDirectory(prefix="servobuddy-gdb-") as directory:
        elf_path = Path(directory) / "image.elf"
        elf_path.write_bytes(elf)
        session = _Session(argv, elf_path)
        try:
            found: dict[str, dict] = {}
            truncated = False
            roots = wanted if wanted is not None else _variable_names(session.console("info variables"))
            for name in roots:
                truncated = _collect(session, name, found) or truncated
                if len(found) >= MAX_OBJECTS:
                    truncated = True
                    break
            objects = list(found.values())
            return {"objects": objects, "truncated": truncated, "source": "gdb"}
        finally:
            session.close()


def decode_elf(payload: object) -> bytes:
    if not isinstance(payload, str) or not payload:
        raise ValueError(ELF_ERROR)
    try:
        raw = base64.b64decode(payload, validate=True)
    except (ValueError, TypeError) as exc:
        raise ValueError(ELF_ERROR) from exc
    if not raw or len(raw) > MAX_ELF_BYTES:
        raise ValueError(ELF_ERROR)
    return raw


def _command_argv(command: object) -> list[str]:
    """Split a saved GDB command into argv. Quotes keep spaces in a path. No shell."""
    if not isinstance(command, str):
        raise ValueError(GDB_ERROR)
    text = command.strip()
    if not text or len(text) > MAX_COMMAND:
        raise ValueError(GDB_ERROR)
    parts: list[str] = []
    buf: list[str] = []
    quoted = False
    for char in text:
        if char == '"':
            quoted = not quoted
            continue
        if not quoted and char.isspace():
            if buf:
                parts.append("".join(buf))
                buf = []
            continue
        if char in _SHELL or ord(char) < 32:
            raise ValueError(GDB_ERROR)
        buf.append(char)
    if quoted:
        raise ValueError(GDB_ERROR)
    if buf:
        parts.append("".join(buf))
    if not parts or any(not part for part in parts):
        raise ValueError(GDB_ERROR)
    return parts


def _validate(argv: list[str]) -> None:
    try:
        completed = subprocess.run(
            [*argv, "-v"], capture_output=True, timeout=5, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError(GDB_ERROR) from exc
    output = (completed.stdout or b"") + (completed.stderr or b"")
    text = output.decode("utf-8", "replace")
    if "GNU" not in text and "gnu" not in text:
        raise ValueError(GDB_ERROR)


def _clean_names(names: list[str] | None) -> list[str] | None:
    if names is None:
        return None
    if not isinstance(names, list) or len(names) > MAX_OBJECTS:
        raise ValueError("符号列表无效")
    cleaned = []
    for name in names:
        if not isinstance(name, str) or not name or len(name) > MAX_NAME or _UNSAFE_NAME.search(name):
            raise ValueError("符号列表无效")
        cleaned.append(name)
    return cleaned


def _variable_names(console: str) -> list[str]:
    names = []
    in_file = False
    for line in console.splitlines():
        if line.startswith("Non-debugging symbols"):
            break
        if line.startswith("File ") or line == "File":
            in_file = True
            continue
        if not in_file or ";" not in line:
            continue
        semi = line.rfind(";")
        space = line.rfind(" ", 0, semi)
        if space < 0:
            continue
        name = line[space + 1:semi]
        if name and name not in names:
            names.append(name)
    return names


def _collect(session: "_Session", name: str, found: dict[str, dict]) -> bool:
    if len(found) >= MAX_OBJECTS or len(name) >= 100 or _UNSAFE_NAME.search(name):
        return len(found) >= MAX_OBJECTS
    address = _address(session.console("p /d &" + name))
    if address is None:
        return False
    kind, output = _type_of(session.console("ptype " + name))
    if kind:
        key = name + "@" + format(address, "x")
        if key not in found and len(found) < MAX_OBJECTS:
            found[key] = {
                "name": name,
                "address": "0x" + format(address, "x"),
                "size": _SIZE[kind],
                "type": kind,
            }
        return len(found) >= MAX_OBJECTS
    truncated = False
    start = 0
    while True:
        semi = output.find(";", start)
        if semi < 0:
            break
        if semi > 0 and output[semi - 1] == ")":
            start = semi + 1
            continue
        space = output.rfind(" ", 0, semi)
        if space < 0:
            break
        member = output[space + 1:semi]
        if member and member != "const" and not member.startswith("*"):
            full = name + "." + member
            if len(full) < 100:
                truncated = _collect(session, full, found) or truncated
        start = semi + 1
        if len(found) >= MAX_OBJECTS:
            return True
    return truncated


def _type_of(console: str) -> tuple[str | None, str]:
    marker = console.find("=")
    if marker < 0:
        return None, console
    line = console[marker + 1:].splitlines()[0].strip() if console[marker + 1:] else ""
    raw = console[marker + 1:]
    changed = True
    while changed:
        changed = False
        if line.startswith("volatile "):
            line = line[9:]
            changed = True
        if line.startswith("const "):
            line = line[6:]
            changed = True
        if line.startswith("static const "):
            line = line[13:]
            changed = True
    if line.startswith("enum {"):
        return "int32_t", raw
    return _TRIVIAL.get(line), raw


def _address(console: str) -> int | None:
    dollar = console.find("$")
    if dollar < 0:
        return None
    rest = console[dollar + 1:]
    equal = rest.find("=")
    if equal < 0:
        return None
    token = rest[equal + 1:].strip().split()[0] if rest[equal + 1:].strip() else ""
    try:
        value = int(token, 10)
    except ValueError:
        return None
    if value < 0:
        return None
    return value


def _mi_console(raw: str) -> str:
    chunks = []
    for line in raw.splitlines():
        if line.startswith('~"') and line.endswith('"') and len(line) >= 3:
            chunks.append(_unquote(line[2:-1]))
    return "".join(chunks)


def _unquote(text: str) -> str:
    out = []
    index = 0
    while index < len(text):
        char = text[index]
        if char != "\\" or index + 1 >= len(text):
            out.append(char)
            index += 1
            continue
        nxt = text[index + 1]
        out.append({"n": "\n", "t": "\t", "r": "\r", '"': '"', "\\": "\\"}.get(nxt, nxt))
        index += 2
    return "".join(out)


class _Session:
    def __init__(self, argv: list[str], elf_path: Path):
        try:
            self.proc = subprocess.Popen(
                [*argv, "-q", "--interpreter=mi", str(elf_path)],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, bufsize=1,
            )
        except OSError as exc:
            raise ValueError(GDB_ERROR) from exc
        self._lock = threading.Lock()
        self._deadline = time.monotonic() + 120
        try:
            self._read_until_prompt(20)
        except Exception:
            self.close()
            raise ValueError(ELF_ERROR)

    def console(self, command: str) -> str:
        if "\n" in command or "\r" in command:
            raise ValueError("符号列表无效")
        with self._lock:
            if self.proc.stdin is None:
                raise ValueError(ELF_ERROR)
            try:
                self.proc.stdin.write(command + "\n")
                self.proc.stdin.flush()
            except OSError as exc:
                raise ValueError(ELF_ERROR) from exc
            return _mi_console(self._read_until_prompt(15))

    def close(self) -> None:
        proc = getattr(self, "proc", None)
        if proc is None:
            return
        if proc.poll() is None:
            try:
                if proc.stdin:
                    proc.stdin.write("-gdb-exit\n")
                    proc.stdin.flush()
            except OSError:
                pass
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=2)
        for pipe in (proc.stdin, proc.stdout, proc.stderr):
            if pipe is not None:
                pipe.close()

    def _read_until_prompt(self, timeout: float) -> str:
        if self.proc.stdout is None:
            raise ValueError(ELF_ERROR)
        limit = min(self._deadline, time.monotonic() + timeout)
        lines: list[str] = []
        while True:
            if time.monotonic() > limit:
                self.proc.kill()
                raise ValueError(ELF_ERROR)
            line = self.proc.stdout.readline()
            if line == "":
                raise ValueError(ELF_ERROR)
            lines.append(line)
            if line.startswith("(gdb)"):
                return "".join(lines)
