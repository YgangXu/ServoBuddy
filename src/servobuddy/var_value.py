"""MCUViewer 1.1.0 sample interpretation used by the acquisition log."""

import struct


def _type_size(kind):
    if kind in ("uint8_t", "int8_t", "unknown"):
        return 1
    if kind in ("uint16_t", "int16_t"):
        return 2
    return 4


def _clamp_bits(value, kind):
    limit = max(0, _type_size(kind) * 8 - 1)
    try:
        number = int(value)
    except (TypeError, ValueError):
        return 0
    return max(0, min(limit, number))


def _source_type(kind):
    return "float" if kind == "f32" else kind


def _mask(config):
    text = str(config.get("mask") or "0xFFFFFFFF")
    text = text[2:] if text[:2].lower() == "0x" else text
    try:
        return int(text, 16) & 0xFFFFFFFF
    except ValueError:
        return 0xFFFFFFFF


def _to_raw(value, kind):
    kind = _source_type(kind)
    if kind == "float":
        return struct.unpack("<I", struct.pack("<f", float(value)))[0]
    width = _type_size(kind)
    truncated = int(value)
    if width == 1:
        return truncated & 0xFF
    if width == 2:
        return truncated & 0xFFFF
    return truncated & 0xFFFFFFFF


def _from_raw(raw, kind):
    kind = _source_type(kind)
    raw &= 0xFFFFFFFF
    if kind == "float":
        return struct.unpack("<f", struct.pack("<I", raw))[0]
    if kind == "int8_t":
        value = raw & 0xFF
        return value - 256 if value >= 128 else value
    if kind == "int16_t":
        value = raw & 0xFFFF
        return value - 65536 if value >= 32768 else value
    if kind == "int32_t":
        return raw - 0x100000000 if raw >= 0x80000000 else raw
    width = _type_size(kind)
    if width == 1:
        return raw & 0xFF
    if width == 2:
        return raw & 0xFFFF
    return raw


def _signed_raw(raw, kind):
    width = _type_size(_source_type(kind))
    if width == 1:
        value = raw & 0xFF
        return value - 256 if value >= 128 else value
    if width == 2:
        value = raw & 0xFFFF
        return value - 65536 if value >= 32768 else value
    raw &= 0xFFFFFFFF
    return raw - 0x100000000 if raw >= 0x80000000 else raw


def _passthrough(view):
    config = view.get("config") or {}
    kind = _source_type(config.get("baseType") or view.get("type") or "")
    shift = int(config.get("shift") or 0)
    high = config.get("highLevel")
    return (
        shift == 0
        and _mask(config) == 0xFFFFFFFF
        and (not high or high == "-")
        and (kind == "float" or kind == _source_type(view.get("type") or ""))
    )


def _base_number(config, bases):
    text = str(config.get("base") or "1")
    if text in bases:
        return bases[text]
    try:
        numeric = float(text)
    except ValueError:
        return 1
    return numeric if numeric != 0 else 1


def transform_sample(value, view, bases=None):
    bases = bases or {}
    if not isinstance(value, (int, float)) or value != value:
        return value
    if _passthrough(view):
        return value
    config = view.get("config") or {}
    kind = config.get("baseType") or view.get("type") or "uint32_t"
    try:
        shift = max(0, int(config.get("shift") or 0))
    except (TypeError, ValueError):
        shift = 0
    raw = (0 if shift >= 32 else ((_to_raw(value, view.get("type") or kind) & 0xFFFFFFFF) >> shift)) & _mask(config)
    high = config.get("highLevel")
    if high in ("signed fixed point", "unsigned fixed point"):
        bits = _clamp_bits(config.get("fractionalBits") if config.get("fractionalBits") is not None else 15, kind)
        integer = _signed_raw(raw, kind) if high == "signed fixed point" else raw & 0xFFFFFFFF
        return (integer / (1 << bits)) * _base_number(config, bases)
    return _from_raw(raw, kind)


def raw_from_double(value, kind, size, config=None, base=1):
    """MCUViewer 1.1.0 Variable::getRawFromDouble. Shift and mask are not reversed."""
    if not isinstance(value, (int, float)) or isinstance(value, bool) or value != value:
        raise ValueError("写入值无效")
    config = config or {}
    high = config.get("highLevel")
    if high in ("signed fixed point", "unsigned fixed point"):
        try:
            scale = float(base)
        except (TypeError, ValueError):
            scale = 1.0
        if scale == 0 or scale != scale:
            raise ValueError("定点 base 无效")
        bits = _clamp_bits(config.get("fractionalBits") if config.get("fractionalBits") is not None else 15, kind)
        raw = int((float(value) / scale) * (1 << bits))
        raw &= 0xFFFFFFFF
    else:
        kind = _source_type(kind or "uint32_t")
        if kind == "float":
            raw = struct.unpack("<I", struct.pack("<f", float(value)))[0]
        elif kind == "int8_t":
            raw = int(value) & 0xFF
            raw = raw - 256 if raw >= 128 else raw
            raw &= 0xFFFFFFFF
        elif kind == "uint8_t" or kind == "unknown":
            raw = int(value) & 0xFF
        elif kind == "int16_t":
            raw = int(value) & 0xFFFF
            raw = raw - 65536 if raw >= 32768 else raw
            raw &= 0xFFFFFFFF
        elif kind == "uint16_t":
            raw = int(value) & 0xFFFF
        elif kind == "int32_t":
            raw = int(value) & 0xFFFFFFFF
        elif kind == "uint32_t":
            raw = int(value) & 0xFFFFFFFF
        else:
            raw = 0
    if size not in (1, 2, 4):
        raise ValueError("写入宽度无效")
    return int(raw).to_bytes(4, "little")[:size]


def transform_log(views, values):
    """Two-pass interpretation so a fractional base can name another logged series."""
    first = [transform_sample(value, view) if value is not None else None for view, value in zip(views, values)]
    bases = {}
    for view, value in zip(views, first):
        if isinstance(value, (int, float)) and value == value:
            bases[view.get("name") or ""] = value
            bases[view.get("id") or ""] = value
    return [
        None if value is None else transform_sample(value, view, bases)
        for view, value in zip(views, values)
    ]
