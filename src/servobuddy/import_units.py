"""A0 unit whitelist and explicit scale/offset conversion (§7.11.1.0 #7)."""

from __future__ import annotations

from .errors import AppError

# Canonical unit -> (scale_to_canonical_base, base_unit)
# Whitelist pairs convert within the same dimension only.
_WHITELIST = {
    "s": (1.0, "s"),
    "ms": (1e-3, "s"),
    "us": (1e-6, "s"),
    "ns": (1e-9, "s"),
    "A": (1.0, "A"),
    "mA": (1e-3, "A"),
    "V": (1.0, "V"),
    "mV": (1e-3, "V"),
    "deg": (1.0, "deg"),
    "rad": (57.29577951308232, "deg"),  # rad -> deg for display base; convert via ratio
    "Hz": (1.0, "Hz"),
    "kHz": (1e3, "Hz"),
    "1": (1.0, "1"),
    "": (1.0, "1"),
}

# Prefer identity bases for angle: convert via rad when either side is rad.
_ANGLE = {"deg", "rad"}


def normalize_unit_token(unit: str) -> str:
    if not isinstance(unit, str):
        raise AppError(422, "IMPORT_UNIT_INVALID", "validation", "Unit must be a string")
    token = unit.strip()
    if token in ("-", "none", "dimensionless"):
        return "1"
    return token


def convert_value(value: float, from_unit: str, to_unit: str, *, scale=None, offset=None) -> float:
    """Convert using whitelist ratio, or explicit scale/offset for non-whitelist units."""
    src = normalize_unit_token(from_unit)
    dst = normalize_unit_token(to_unit)
    if src == dst:
        return float(value)
    if scale is not None or offset is not None:
        if src in _WHITELIST and dst in _WHITELIST:
            # Explicit override only when dimension would otherwise conflict or be unknown.
            pass
        factor = 1.0 if scale is None else float(scale)
        bias = 0.0 if offset is None else float(offset)
        return float(value) * factor + bias
    if src not in _WHITELIST or dst not in _WHITELIST:
        raise AppError(
            422, "IMPORT_UNIT_UNKNOWN", "validation",
            f"Unit '{from_unit}'→'{to_unit}' is outside whitelist; provide scale and offset",
        )
    if src in _ANGLE and dst in _ANGLE:
        if src == "rad" and dst == "deg":
            return float(value) * 180.0 / 3.141592653589793
        if src == "deg" and dst == "rad":
            return float(value) * 3.141592653589793 / 180.0
        return float(value)
    src_scale, src_base = _WHITELIST[src]
    dst_scale, dst_base = _WHITELIST[dst]
    if src_base != dst_base:
        raise AppError(
            422, "IMPORT_UNIT_CONFLICT", "validation",
            f"Dimension conflict converting '{from_unit}' to '{to_unit}'",
        )
    # value_in_base = value * src_scale; result = value_in_base / dst_scale
    return float(value) * src_scale / dst_scale


def is_whitelisted(unit: str) -> bool:
    return normalize_unit_token(unit) in _WHITELIST
