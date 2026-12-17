"""Normalize mapped tabular data into uniform float32 samples (§7.11.1.0)."""

from __future__ import annotations

import math
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
import statistics
import struct
from uuid import uuid4

from .errors import AppError
from .import_layout import alias_time_unit
from .import_units import convert_value, normalize_unit_token

VALID = 0
MISSING = 1
SATURATED = 2
DECODE_ERROR = 3
CLOCK_UNCERTAIN = 4

QUALITY_NAMES = {
    VALID: "VALID",
    MISSING: "MISSING",
    SATURATED: "SATURATED",
    DECODE_ERROR: "DECODE_ERROR",
    CLOCK_UNCERTAIN: "CLOCK_UNCERTAIN",
}


def parse_cell(raw: str, *, saturate_min=None, saturate_max=None) -> tuple[float, int, str | None]:
    """Return (value, quality, warning). MISSING/DECODE_ERROR force value 0.0."""
    text = "" if raw is None else str(raw).strip()
    if text == "" or text.lower() in {"nan", "na", "n/a", "null"}:
        return 0.0, MISSING, None
    try:
        number = float(text.replace(",", ".")) if "," in text and "." not in text else float(text)
    except ValueError:
        return 0.0, DECODE_ERROR, None
    if not math.isfinite(number):
        return 0.0, DECODE_ERROR, None
    if saturate_min is not None and number < float(saturate_min):
        return 0.0, SATURATED, None
    if saturate_max is not None and number > float(saturate_max):
        return 0.0, SATURATED, None
    packed = struct.pack("<f", number)
    narrowed = struct.unpack("<f", packed)[0]
    if not math.isfinite(narrowed):
        return 0.0, DECODE_ERROR, None
    warning = None
    if narrowed != number:
        warning = "float32_precision"
    return narrowed, VALID, warning


def evaluate_timebase(time_values_ns: list[int]) -> dict:
    if len(time_values_ns) < 2:
        raise AppError(422, "IMPORT_TIMEBASE_INVALID", "validation", "Need at least two timestamps")
    deltas = []
    equal_steps = 0
    for previous, current in zip(time_values_ns, time_values_ns[1:]):
        if current < previous:
            return {
                "kind": "invalid",
                "reason": "non_monotonic",
                "period_ns": None,
                "uniform": False,
            }
        if current == previous:
            equal_steps += 1
            continue
        deltas.append(current - previous)
    if not deltas:
        return {
            "kind": "invalid",
            "reason": "non_monotonic",
            "period_ns": None,
            "uniform": False,
            "equal_steps": equal_steps,
        }
    period = int(statistics.median(deltas))
    if period < 1:
        return {"kind": "invalid", "reason": "period_lt_1", "period_ns": None, "uniform": False}
    if equal_steps:
        # Duplicate stamps (common when source time is ms-rounded) still fail Uniform,
        # but expose a suggested period so the UI can offer declared-rate rebuild.
        return {
            "kind": "invalid",
            "reason": "non_monotonic",
            "period_ns": period,
            "uniform": False,
            "equal_steps": equal_steps,
            "suggested_sample_rate_hz": 1e9 / period,
        }
    tolerance = max(1, int(1e-6 * period))
    for delta in deltas:
        if abs(delta - period) > tolerance:
            return {
                "kind": "non_uniform",
                "reason": "spacing_exceeds_tolerance",
                "period_ns": period,
                "uniform": False,
                "tolerance_ns": tolerance,
                "suggested_sample_rate_hz": 1e9 / period,
            }
    return {
        "kind": "uniform",
        "reason": None,
        "period_ns": period,
        "uniform": True,
        "tolerance_ns": tolerance,
        "t0_ns": time_values_ns[0],
    }


def declared_rate_timebase(sample_count: int, sample_rate_hz: float) -> dict:
    """Build a uniform relative time axis from an explicit user-declared rate (§7.11.1.3)."""
    if sample_count < 2:
        raise AppError(422, "IMPORT_TIMEBASE_INVALID", "validation", "Need at least two timestamps")
    try:
        rate = float(sample_rate_hz)
    except (TypeError, ValueError) as exc:
        raise AppError(422, "IMPORT_SAMPLE_RATE_INVALID", "validation", "sample_rate_hz must be a number") from exc
    if not math.isfinite(rate) or rate <= 0:
        raise AppError(422, "IMPORT_SAMPLE_RATE_INVALID", "validation", "sample_rate_hz must be > 0")
    period = int(Decimal(1_000_000_000) / Decimal(str(rate)))
    if period < 1:
        raise AppError(422, "IMPORT_SAMPLE_RATE_INVALID", "validation", "sample_rate_hz is too high")
    times = [index * period for index in range(sample_count)]
    return {
        "kind": "uniform",
        "reason": None,
        "period_ns": period,
        "uniform": True,
        "tolerance_ns": 0,
        "t0_ns": 0,
        "times_ns": times,
        "source": "declared_rate",
        "sample_rate_hz": rate,
    }


def time_cell_to_ns(raw: str, *, mode: str, unit: str = "s") -> tuple[int | None, int]:
    """Parse a time cell. Relative mode only for A0 defaults (clock_domain=import_relative).

    Timestamps are parsed as exact decimals: float32 (or even float64) narrowing
    would turn an evenly spaced column such as 0.000..0.999 s into jittered ns.
    """
    text = "" if raw is None else str(raw).strip()
    if text == "" or text.lower() in {"nan", "na", "n/a", "null"}:
        return None, MISSING
    try:
        value = Decimal(text.replace(",", ".") if "," in text and "." not in text else text)
    except InvalidOperation:
        return None, DECODE_ERROR
    if not value.is_finite():
        return None, DECODE_ERROR
    token = normalize_unit_token(alias_time_unit(unit) or unit)
    if mode == "relative":
        scale = {"ns": 1, "us": 1_000, "ms": 1_000_000, "s": 1_000_000_000}.get(token)
        if scale is None:
            raise AppError(422, "IMPORT_TIME_UNIT_INVALID", "validation", f"Unsupported time unit: {unit}")
        return int((value * scale).to_integral_value(rounding=ROUND_HALF_EVEN)), VALID
    raise AppError(
        422, "IMPORT_ABSOLUTE_TIME_REQUIRES_TZ", "validation",
        "Absolute timestamps require an explicit timezone before commit",
    )


def build_channel_samples(table_rows, mapping) -> dict:
    """Apply mapping to produce time_ns + channel samples with quality codes."""
    time_col = mapping.get("time_column")
    if time_col in ("", "none"):
        time_col = None
    elif isinstance(time_col, str) and time_col.lstrip("-").isdigit():
        time_col = int(time_col)
    if time_col is not None and int(time_col) < 0:
        time_col = None
    time_unit = mapping.get("time_unit", "s")
    time_mode = mapping.get("time_mode", "relative")
    if time_mode != "relative":
        if not mapping.get("timezone"):
            raise AppError(
                422, "IMPORT_ABSOLUTE_TIME_REQUIRES_TZ", "validation",
                "Absolute timestamps require an explicit timezone before commit",
            )
        raise AppError(422, "IMPORT_ABSOLUTE_TIME_UNSUPPORTED", "validation",
                       "A0 first knife only supports relative time columns")
    channels_map = mapping["channels"]
    if not channels_map:
        raise AppError(422, "IMPORT_CHANNELS_REQUIRED", "validation", "At least one channel is required")

    times = []
    channel_series = {
        item["name"]: {"unit": item.get("unit", "1"), "values": [], "qualities": [], "warnings": []}
        for item in channels_map
    }
    for row in table_rows:
        if time_col is None:
            times.append(None)
        elif time_col >= len(row):
            times.append(None)
            for series in channel_series.values():
                series["values"].append(0.0)
                series["qualities"].append(DECODE_ERROR)
            continue
        else:
            t_ns, t_quality = time_cell_to_ns(row[time_col], mode="relative", unit=time_unit)
            times.append(t_ns if t_quality == VALID else None)
        for item in channels_map:
            index = item["column"]
            name = item["name"]
            series = channel_series[name]
            if index >= len(row):
                series["values"].append(0.0)
                series["qualities"].append(DECODE_ERROR)
                continue
            quality_column = item.get("quality_column")
            if quality_column is not None and quality_column < len(row) and str(row[quality_column]).strip() != "":
                try:
                    declared = int(str(row[quality_column]).strip())
                except ValueError:
                    declared = DECODE_ERROR
                if declared in (MISSING, DECODE_ERROR):
                    series["values"].append(0.0)
                    series["qualities"].append(declared)
                    continue
                value, quality, warning = parse_cell(
                    row[index],
                    saturate_min=item.get("saturate_min"),
                    saturate_max=item.get("saturate_max"),
                )
                if quality == VALID and declared in (VALID, SATURATED, CLOCK_UNCERTAIN):
                    quality = declared
            else:
                value, quality, warning = parse_cell(
                    row[index],
                    saturate_min=item.get("saturate_min"),
                    saturate_max=item.get("saturate_max"),
                )
            src_unit = item.get("source_unit") or item.get("unit", "1")
            dst_unit = item.get("unit", src_unit)
            if quality == VALID and (src_unit != dst_unit or item.get("scale") is not None):
                try:
                    value = convert_value(
                        value, src_unit, dst_unit,
                        scale=item.get("scale"), offset=item.get("offset"),
                    )
                    packed = struct.pack("<f", value)
                    value = struct.unpack("<f", packed)[0]
                    if not math.isfinite(value):
                        value, quality = 0.0, DECODE_ERROR
                except AppError:
                    value, quality = 0.0, DECODE_ERROR
            series["values"].append(value if quality not in (MISSING, DECODE_ERROR) else 0.0)
            series["qualities"].append(quality)
            if warning:
                series["warnings"].append(warning)

    # Reject columns that are entirely failed.
    for name, series in channel_series.items():
        if all(q in (MISSING, DECODE_ERROR) for q in series["qualities"]):
            raise AppError(
                422, "IMPORT_CHANNEL_ALL_FAILED", "validation",
                f"Channel '{name}' has no valid samples",
            )

    axis_mode = str(mapping.get("time_axis_mode") or "column")
    if time_col is None and axis_mode != "declared_rate":
        raise AppError(
            422, "IMPORT_TIME_COLUMN_REQUIRED", "validation",
            "没有时间列时必须填写采样率",
        )
    if axis_mode == "declared_rate":
        # §7.11.1.3: time may come from explicit user-declared sample rate.
        synthesized = declared_rate_timebase(len(times), mapping.get("sample_rate_hz"))
        timebase = {key: value for key, value in synthesized.items() if key != "times_ns"}
        return {
            "ok": True,
            "profile_compatible": True,
            "timebase": timebase,
            "times_ns": synthesized["times_ns"],
            "channels": channel_series,
            "clock_domain": "import_relative",
            "t0_ns": 0,
        }

    if any(t is None for t in times):
        column_result = {
            "ok": False,
            "profile_compatible": False,
            "timebase": {"kind": "invalid", "reason": "missing_or_decode_time", "uniform": False},
            "times_ns": times,
            "channels": channel_series,
        }
    else:
        # Shift relative times so first sample is t0_ns=0 for import_relative default.
        t0 = times[0]
        shifted = [t - t0 for t in times]
        timebase = evaluate_timebase(shifted)
        column_result = {
            "ok": timebase["uniform"],
            "profile_compatible": timebase["uniform"],
            "timebase": timebase,
            "times_ns": shifted,
            "channels": channel_series,
            "clock_domain": "import_relative",
            "t0_ns": 0,
        }

    # Wizard / API opt-in: when the time column is uneven but yields a median Δt,
    # rebuild a uniform axis from that rate (still an explicit sample_rate_hz in the
    # mapping snapshot — not a row-count guess; §7.11.1.3).
    if (
        not column_result["ok"]
        and mapping.get("auto_declared_rate")
        and axis_mode == "column"
    ):
        suggested = column_result["timebase"].get("suggested_sample_rate_hz")
        if suggested:
            synthesized = declared_rate_timebase(len(times), suggested)
            timebase = {key: value for key, value in synthesized.items() if key != "times_ns"}
            timebase["rebuilt_from"] = column_result["timebase"].get("reason")
            return {
                "ok": True,
                "profile_compatible": True,
                "timebase": timebase,
                "times_ns": synthesized["times_ns"],
                "channels": channel_series,
                "clock_domain": "import_relative",
                "t0_ns": 0,
                "mapping_override": {
                    "time_axis_mode": "declared_rate",
                    "sample_rate_hz": float(suggested),
                },
            }

    return column_result


def channel_defs_from_mapping(mapping) -> list[dict]:
    return [
        {
            "channel_id": item.get("channel_id") or str(uuid4()),
            "name": item["name"],
            "unit": normalize_unit_token(item.get("unit", "1")) or "1",
            "dtype": "float32",
        }
        for item in mapping["channels"]
    ]
