"""Pure signal values for the V1.5 tool algorithms. No UI or dataset I/O."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

ALGORITHM_VERSION = "sb-signal-v15.1"


class ToolFailure(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Signal:
    values: np.ndarray
    sample_rate_hz: float | None
    t0_seconds: float
    unit: str
    name: str
    signal_id: str
    timestamps: np.ndarray | None = None

    def __post_init__(self):
        self.values = np.asarray(self.values, dtype=np.float64)
        if self.timestamps is not None:
            self.timestamps = np.asarray(self.timestamps, dtype=np.float64)
            if self.timestamps.shape != self.values.shape:
                raise ToolFailure("TIMEBASE_LENGTH", "时间戳长度必须与样本长度一致")
            if len(self.timestamps) > 1 and np.any(np.diff(self.timestamps) <= 0):
                raise ToolFailure("TIMEBASE_ORDER", "时间轴必须严格递增")
            if self.sample_rate_hz and len(self.timestamps) > 1:
                dt = np.median(np.diff(self.timestamps))
                if dt <= 0 or abs(self.sample_rate_hz * dt - 1) > 1e-4:
                    raise ToolFailure("TIMEBASE_CONFLICT", "采样率与时间戳不一致")

    def finite_mask(self) -> np.ndarray:
        return np.isfinite(self.values)

    def time_seconds(self) -> np.ndarray:
        if self.timestamps is not None:
            return self.timestamps
        rate = self.require_uniform()
        return self.t0_seconds + np.arange(len(self.values), dtype=np.float64) / rate

    def require_uniform(self) -> float:
        if self.timestamps is not None:
            if len(self.timestamps) < 2:
                raise ToolFailure("TIMEBASE_SHORT", "至少需要两个时间点")
            dt = np.diff(self.timestamps)
            med = float(np.median(dt))
            if med <= 0 or float(np.max(np.abs(dt - med) / med)) > 1e-6:
                raise ToolFailure("TIMEBASE_NONUNIFORM", "该算法需要等间隔采样，请先重采样")
            return 1.0 / med
        if not self.sample_rate_hz or self.sample_rate_hz <= 0:
            raise ToolFailure("TIMEBASE_MISSING", "缺少采样率或时间戳")
        return float(self.sample_rate_hz)

    def require_real_finite(self, minimum: int, what: str = "有效样本") -> np.ndarray:
        if np.any(np.isinf(self.values)):
            raise ToolFailure("NONFINITE", "输入含 Inf，不能静默替换")
        finite = self.values[self.finite_mask()]
        if finite.size < minimum:
            raise ToolFailure("TOO_SHORT", f"{what}不足 {minimum} 点")
        return self.values


@dataclass
class ToolOutput:
    algorithm_id: str
    status: str = "success"
    metrics: dict = field(default_factory=dict)
    metric_entries: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    tables: list = field(default_factory=list)
    series_kind: str | None = None
    series_columns: list = field(default_factory=list)
    series_units: list = field(default_factory=list)
    bins: list | None = None
    derived: list = field(default_factory=list)
    presentation: str = "metrics"
    resolved: dict = field(default_factory=dict)

    def warn(self, code: str, message: str):
        self.warnings.append({"code": code, "message": message})
        if self.status == "success":
            self.status = "warning"

    def add_metric(self, name: str, value, unit: str | None = None):
        if isinstance(value, float) and not np.isfinite(value):
            value = None
        self.metrics[name] = value
        self.metric_entries.append({"name": name, "value": value, "unit": unit})

    def as_dict(self) -> dict:
        return {
            "algorithm_id": self.algorithm_id,
            "algorithm_version": ALGORITHM_VERSION,
            "status": self.status,
            "metrics": _jsonify(self.metrics),
            "metric_entries": _jsonify(self.metric_entries),
            "warnings": self.warnings,
            "tables": _jsonify(self.tables),
            "series_kind": self.series_kind,
            "series_columns": self.series_columns,
            "series_units": self.series_units,
            "bins": _jsonify(self.bins),
            "derived": [_jsonify(item) for item in self.derived],
            "presentation": self.presentation,
            "resolved": _jsonify(self.resolved),
        }


def _jsonify(value):
    if isinstance(value, dict):
        return {str(key): _jsonify(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonify(item) for item in value]
    if isinstance(value, np.ndarray):
        return _jsonify(value.tolist())
    if isinstance(value, (np.floating, float)):
        number = float(value)
        return number if np.isfinite(number) else None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    return value


def number(parameters: dict, key: str, default=None, *, required=False):
    if key not in parameters or parameters[key] in (None, ""):
        if required:
            raise ToolFailure("PARAM_REQUIRED", f"缺少参数 {key}")
        return default
    try:
        value = float(parameters[key])
    except (TypeError, ValueError) as exc:
        raise ToolFailure("PARAM_TYPE", f"{key} 必须是数字") from exc
    if not np.isfinite(value):
        raise ToolFailure("PARAM_TYPE", f"{key} 必须是有限数字")
    return value


def integer(parameters: dict, key: str, default=None, *, required=False):
    value = number(parameters, key, default, required=required)
    if value is None:
        return None
    if abs(value - round(value)) > 1e-9:
        raise ToolFailure("PARAM_TYPE", f"{key} 必须是整数")
    return int(round(value))


def choice(parameters: dict, key: str, allowed: tuple[str, ...], default: str):
    value = parameters.get(key, default)
    if value in (None, ""):
        value = default
    if value not in allowed:
        raise ToolFailure("PARAM_ENUM", f"{key} 必须是 {'/'.join(allowed)}")
    return value


def finite_slice(values: np.ndarray) -> np.ndarray:
    mask = np.isfinite(values)
    if not np.any(mask):
        raise ToolFailure("TOO_SHORT", "没有有效样本")
    if np.any(np.isinf(values)):
        raise ToolFailure("NONFINITE", "输入含 Inf，不能静默替换")
    return values[mask]
