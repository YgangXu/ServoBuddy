"""Read-only probe discovery. Listing never opens a debug session."""

import shutil
import subprocess


def list_probes(kind):
    if kind not in ("STLINK", "JLINK"):
        raise ValueError("未知探针类型")
    if kind != "STLINK" or not shutil.which("st-info"):
        return {"kind": kind, "devices": []}
    try:
        completed = subprocess.run(
            ["st-info", "--probe"], capture_output=True, text=True, timeout=2, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {"kind": kind, "devices": []}
    devices = []
    for line in (completed.stdout + "\n" + completed.stderr).splitlines():
        if "serial" not in line.lower():
            continue
        serial = line.split(":")[-1].strip()
        if serial and serial not in devices:
            devices.append(serial)
    return {"kind": kind, "devices": devices}
