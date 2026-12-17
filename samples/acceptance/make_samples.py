"""Generate the small A0-A5 acceptance sample files in this directory.

Deterministic (fixed seed); rerun with `python samples/acceptance/make_samples.py`.
"""

from __future__ import annotations

import io
import math
import random
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
RATE = 2560
COUNT = 4096


def _t(i: int, rate: int = RATE) -> float:
    return i / rate


def _fmt(value: float) -> str:
    return f"{value:.6g}"


def sine_mix(rng: random.Random) -> str:
    """50 Hz 1.0 A + 400 Hz 0.2 A + noise; voltage 24 V DC + 0.5 V 50 Hz."""
    lines = ["time_s,current_A,voltage_V"]
    for i in range(COUNT):
        t = _t(i)
        current = math.sin(2 * math.pi * 50 * t) + 0.2 * math.sin(2 * math.pi * 400 * t) + rng.gauss(0, 0.02)
        voltage = 24 + 0.5 * math.sin(2 * math.pi * 50 * t + math.pi / 6) + rng.gauss(0, 0.01)
        lines.append(f"{t:.9f},{_fmt(current)},{_fmt(voltage)}")
    return "\n".join(lines) + "\n"


def chirp_step(rng: random.Random) -> str:
    """Tab-separated with comment lines: 10->800 Hz chirp and a 2nd-order step at 0.25 s."""
    zeta, wn, t_step = 0.3, 2 * math.pi * 20, 0.25
    wd = wn * math.sqrt(1 - zeta * zeta)
    phi = math.acos(zeta)
    lines = [
        "# ServoBuddy acceptance sample: chirp + step response",
        "# rate 2560 Hz, 4096 samples, time in seconds",
        "time\tchirp\tposition",
    ]
    f0, f1 = 10.0, 800.0
    for i in range(COUNT):
        t = _t(i)
        chirp = math.sin(2 * math.pi * (f0 * t + (f1 - f0) * t * t / 2))
        if t < t_step:
            position = 0.0
        else:
            tau = t - t_step
            position = 1 - math.exp(-zeta * wn * tau) * math.sin(wd * tau + phi) / math.sqrt(1 - zeta * zeta)
        lines.append(f"{t:.9f}\t{_fmt(chirp)}\t{_fmt(position + rng.gauss(0, 0.002))}")
    return "\n".join(lines) + "\n"


def delay_pair(rng: random.Random) -> str:
    """y = 0.8 * x delayed by 12 samples (4.6875 ms) + noise."""
    delay = 12
    raw = [rng.gauss(0, 1) for _ in range(COUNT + delay + 8)]
    x = [sum(raw[i:i + 8]) / 8 for i in range(COUNT + delay)]
    lines = ["time_s,command_A,feedback_A"]
    for i in range(COUNT):
        xi = x[i + delay]
        yi = 0.8 * x[i] + rng.gauss(0, 0.02)
        lines.append(f"{_t(i):.9f},{_fmt(xi)},{_fmt(yi)}")
    return "\n".join(lines) + "\n"


def quality_issues() -> str:
    """1 kHz, time column in ms; a handful of empty / nan / text / inf cells."""
    bad = {100: "", 101: "nan", 250: "abc", 400: "inf", 401: "-inf", 700: "N/A"}
    lines = ["time_ms,current_A"]
    for i in range(1000):
        value = bad.get(i, _fmt(0.5 * math.sin(2 * math.pi * 10 * i / 1000)))
        lines.append(f"{i},{value}")
    return "\n".join(lines) + "\n"


def motor_rows(rng: random.Random) -> list[list]:
    """Speed ramp current and angle; 2048 samples at 1280 Hz."""
    rows: list[list] = [["time_s", "iq_A", "angle_deg"]]
    angle = 0.0
    for i in range(2048):
        t = i / 1280
        speed_hz = 5 + 20 * t
        angle = (angle + 360 * speed_hz / 1280) % 360
        iq = 2.0 + 0.3 * math.sin(2 * math.pi * 6 * speed_hz * t) + rng.gauss(0, 0.01)
        rows.append([round(t, 9), round(iq, 6), round(angle, 4)])
    return rows


def xlsx_bytes(rows: list[list], sheet: str = "motor") -> bytes:
    shared: list[str] = []
    body = []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, value in enumerate(row):
            ref = f"{chr(ord('A') + c)}{r}"
            if isinstance(value, (int, float)):
                cells.append(f'<c r="{ref}"><v>{value}</v></c>')
            else:
                cells.append(f'<c r="{ref}" t="s"><v>{len(shared)}</v></c>')
                shared.append(str(value))
        body.append(f'<row r="{r}">{"".join(cells)}</row>')
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pkg = "http://schemas.openxmlformats.org/package/2006/relationships"
    files = {
        "[Content_Types].xml": (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
            "</Types>"),
        "_rels/.rels": (
            f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="{pkg}">'
            f'<Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
        "xl/workbook.xml": (
            f'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="{main}" xmlns:r="{rel}">'
            f'<sheets><sheet name="{escape(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        "xl/_rels/workbook.xml.rels": (
            f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="{pkg}">'
            f'<Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/>'
            f'<Relationship Id="rId2" Type="{rel}/sharedStrings" Target="sharedStrings.xml"/></Relationships>'),
        "xl/worksheets/sheet1.xml": (
            f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="{main}"><sheetData>'
            + "".join(body) + "</sheetData></worksheet>"),
        "xl/sharedStrings.xml": (
            f'<?xml version="1.0" encoding="UTF-8"?><sst xmlns="{main}" count="{len(shared)}" uniqueCount="{len(shared)}">'
            + "".join(f"<si><t>{escape(text)}</t></si>" for text in shared) + "</sst>"),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, text in files.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            archive.writestr(info, text, zipfile.ZIP_DEFLATED)
    return buffer.getvalue()


def build() -> dict[str, bytes]:
    rng = random.Random(20261216)
    return {
        "01_sine_mix.csv": sine_mix(rng).encode(),
        "02_chirp_step.txt": chirp_step(rng).encode(),
        "03_delay_pair.csv": delay_pair(rng).encode(),
        "04_quality_issues.csv": quality_issues().encode(),
        "05_motor.xlsx": xlsx_bytes(motor_rows(rng)),
    }


def main() -> None:
    for name, content in build().items():
        (HERE / name).write_bytes(content)
        print(f"{name}: {len(content)} bytes")


if __name__ == "__main__":
    main()
