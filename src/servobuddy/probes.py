"""Read-only probe discovery. Listing never opens a debug session."""

import re
import shutil
import subprocess

from .probe_source import fake_probe


def _serials_from_stlink():
    if not shutil.which("st-info"):
        return []
    try:
        completed = subprocess.run(
            ["st-info", "--probe"], capture_output=True, text=True, timeout=2, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    devices = []
    for line in (completed.stdout + "\n" + completed.stderr).splitlines():
        if "serial" not in line.lower():
            continue
        serial = line.split(":")[-1].strip()
        if serial and serial not in devices:
            devices.append(serial)
    return devices


def _serials_from_jlink():
    from .jlink_dll import list_serials, load_library
    library = load_library()
    if library is not None:
        try:
            found = list_serials(library)
        except OSError:
            found = []
        if found:
            return found
    binary = shutil.which("JLinkExe") or shutil.which("JLinkExe.exe")
    if not binary:
        return []
    try:
        completed = subprocess.run(
            [binary, "-NoGui", "1"],
            input="ShowEmuList\nexit\n",
            capture_output=True, text=True, timeout=4, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    devices = []
    for match in re.finditer(r"Serial number:\s*([0-9A-Za-z]+)", completed.stdout + "\n" + completed.stderr):
        serial = match.group(1)
        if serial not in devices:
            devices.append(serial)
    return devices


def read_target_name(kind, serial):
    if kind != "JLINK":
        raise ValueError("只有 JLINK 读取目标名")
    if not isinstance(serial, str) or not serial:
        raise ValueError("No debug probes found!")
    fake = fake_probe()
    if fake and str(fake.get("serial")) == serial and fake.get("kind", "STLINK") == "JLINK":
        target = fake.get("target") or ""
        if not target:
            raise ValueError("Could not read target name")
        return {"kind": kind, "serial": serial, "target": str(target), "devices": [str(target)]}
    from .jlink_dll import list_device_names, load_library
    library = load_library()
    if library is None:
        raise ValueError("J-Link library not installed")
    try:
        devices = list_device_names(library)
    except OSError as exc:
        raise ValueError("Could not read target name") from exc
    if not devices:
        raise ValueError("Could not read target name")
    return {"kind": kind, "serial": serial, "target": "", "devices": devices}


def list_probes(kind):
    if kind not in ("STLINK", "JLINK"):
        raise ValueError("未知探针类型")
    devices = _serials_from_jlink() if kind == "JLINK" else _serials_from_stlink()
    fake = fake_probe()
    if fake and fake.get("kind", "STLINK") == kind and fake["serial"] not in devices:
        devices.append(str(fake["serial"]))
    return {"kind": kind, "devices": devices}
