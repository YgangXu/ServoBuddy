"""A3 transforms: whitelisted operations that turn Signal windows into Derived Datasets.

Each operation records parameters, unit rule, time-axis handling and warnings; the
output is a new complete Dataset (`source.type = "derived"`). Source Datasets are
never modified.
"""

from math import isfinite, sqrt
from uuid import uuid4

from . import signal_processing as dsp
from .signal_analysis import AnalysisError, valid_value
from .tool_contract import assert_filter_parameters

TRANSFORM_VERSION = dsp.PROCESSING_VERSION
UNARY_POINTWISE = ("abs", "square", "sqrt", "scale")
BINARY = ("add", "subtract", "multiply", "divide")
CONTIGUOUS = ("derivative", "integral", "detrend", "normalize", "filter", "decimate", "upsample")
TIME = ("time_shift",)
OPERATIONS = UNARY_POINTWISE + BINARY + CONTIGUOUS + TIME
MAX_OUTPUT_SAMPLES = 131072
PARAMETERS = {
    "scale": ("scale", "offset", "unit"),
    "time_shift": ("shift_ns",),
    "derivative": ("order",),
    "integral": ("initial",),
    "detrend": ("mode",),
    "normalize": ("mode",),
    "decimate": ("factor", "taps"),
    "upsample": ("factor",),
    "filter": ("family", "kind", "direction", "initial", "cutoff_hz", "taps", "order", "q"),
}
_FAILED = (1, 3)


def _error(message, code="ANALYSIS_INVALID_PARAMETERS"):
    return AnalysisError(code, message)


def _contiguous(samples, quality_policy):
    if any(not valid_value(value, quality, quality_policy) for value, quality in samples):
        raise AnalysisError("ANALYSIS_NONCONTIGUOUS",
                            "This operation requires a contiguous window of valid samples; "
                            "it does not bridge missing intervals")
    return [float(value) for value, _ in samples]


def _unit(unit):
    return unit or "1"


def _compound(unit):
    return unit if all(char not in unit for char in "·/ ") else f"({unit})"


def _pointwise(samples, function):
    output, failures = [], 0
    for value, quality in samples:
        if quality in _FAILED or not isfinite(value):
            output.append((0.0, quality if quality in _FAILED else 3))
            continue
        try:
            result = function(value)
        except (ValueError, ZeroDivisionError, OverflowError):
            output.append((0.0, 3))
            failures += 1
            continue
        result, flagged = dsp.to_float32_quality(result)
        if flagged:
            failures += 1
            output.append((0.0, 3))
        else:
            output.append((result, quality))
    return output, failures


def _sqrt(value):
    if value < 0:
        raise ValueError("negative")
    return sqrt(value)


def _check_compatible(left_source, right_source, left, right):
    if left_source["time_base"]["period_ns"] != right_source["time_base"]["period_ns"]:
        raise AnalysisError("ANALYSIS_RATE_MISMATCH", "Binary operations require matching sample periods")
    if len(left) != len(right):
        raise _error("Binary operations require equal-length windows")


def check_parameters(operation, parameters, *, rate_hz=None):
    if not isinstance(parameters, dict):
        raise _error("parameters must be an object")
    unknown = sorted(set(parameters) - set(PARAMETERS.get(operation, ())))
    if unknown:
        raise _error(f"Unknown parameters for {operation}: {', '.join(unknown)}")
    if operation == "filter":
        try:
            assert_filter_parameters(parameters, rate_hz=rate_hz)
        except ValueError as exc:
            raise _error(str(exc)) from exc
    elif operation == "time_shift":
        shift_ns = parameters.get("shift_ns")
        if type(shift_ns) is not int:
            raise _error("time_shift requires integer shift_ns")


def apply(operation, parameters, source, samples, *, other=None, other_samples=None, quality_policy=None):
    """Return dict(values=[(v, q)], unit, t0_ns, period_ns, unit_rule, time_axis, details, warnings)."""
    if operation not in OPERATIONS:
        raise _error(f"Unsupported operation: {operation}")
    unit = _unit(source["unit"])
    period_ns = source["time_base"]["period_ns"]
    t0_ns = source["time_start_ns"]
    dt = period_ns / 1e9
    rate = source["rate_hz"]
    check_parameters(operation, parameters, rate_hz=rate)
    warnings, details = [], {}
    time_axis = {"rule": "unchanged", "t0_ns": t0_ns, "period_ns": period_ns}

    if operation in UNARY_POINTWISE:
        if operation == "abs":
            output, failures = _pointwise(samples, abs)
            out_unit, rule = unit, "unit(x)"
        elif operation == "square":
            output, failures = _pointwise(samples, lambda value: value * value)
            out_unit, rule = f"{_compound(unit)}²", "unit(x)^2"
        elif operation == "sqrt":
            output, failures = _pointwise(samples, _sqrt)
            out_unit, rule = f"√{_compound(unit)}", "unit(x)^(1/2)"
            if failures:
                warnings.append(f"{failures} negative samples marked DECODE_ERROR (sqrt undefined)")
        else:
            scale, offset = parameters.get("scale", 1.0), parameters.get("offset", 0.0)
            if not all(isinstance(item, (int, float)) and isfinite(item) for item in (scale, offset)):
                raise _error("scale and offset must be finite numbers")
            out_unit = parameters.get("unit", unit)
            if not isinstance(out_unit, str) or not out_unit:
                raise _error("unit must be a non-empty string")
            output, failures = _pointwise(samples, lambda value: value * scale + offset)
            rule = "explicit unit" if "unit" in parameters else "unit(x)"
            details = {"scale": scale, "offset": offset}
        if failures and operation != "sqrt":
            warnings.append(f"{failures} samples overflowed float32 and were marked DECODE_ERROR")

    elif operation in BINARY:
        if other is None:
            raise _error("Binary operations require a second signal")
        _check_compatible(source, other, samples, other_samples)
        other_unit = _unit(other["unit"])
        if operation in ("add", "subtract"):
            if unit != other_unit:
                raise AnalysisError("ANALYSIS_UNIT_MISMATCH",
                                    f"Cannot {operation} '{unit}' and '{other_unit}'")
            out_unit, rule = unit, "unit(x) == unit(y)"
        elif operation == "multiply":
            out_unit, rule = f"{_compound(unit)}·{_compound(other_unit)}", "unit(x)·unit(y)"
        else:
            out_unit = "1" if unit == other_unit else f"{_compound(unit)}/{_compound(other_unit)}"
            rule = "unit(x)/unit(y)"
        function = {
            "add": lambda a, b: a + b, "subtract": lambda a, b: a - b,
            "multiply": lambda a, b: a * b, "divide": lambda a, b: a / b,
        }[operation]
        output, failures, zero_divisions = [], 0, 0
        for (a, qa), (b, qb) in zip(samples, other_samples, strict=True):
            if qa in _FAILED or qb in _FAILED or not (isfinite(a) and isfinite(b)):
                code = 1 if 1 in (qa, qb) else 3
                output.append((0.0, code))
                continue
            if operation == "divide" and b == 0:
                zero_divisions += 1
                output.append((0.0, 3))
                continue
            result, flagged = dsp.to_float32_quality(function(a, b))
            if flagged:
                failures += 1
                output.append((0.0, 3))
            else:
                output.append((result, qa or qb))
        if zero_divisions:
            warnings.append(f"{zero_divisions} zero divisors marked DECODE_ERROR")
        if failures:
            warnings.append(f"{failures} samples overflowed float32 and were marked DECODE_ERROR")
        time_axis["alignment"] = "index-paired windows with equal period; second signal t0 " \
                                 f"{other['time_start_ns']} ns"

    elif operation == "time_shift":
        shift_ns = parameters.get("shift_ns")
        if type(shift_ns) is not int:
            raise _error("time_shift requires integer shift_ns")
        if t0_ns + shift_ns < 0:
            raise _error("time_shift would move t0 before 0 ns")
        output = list(samples)
        out_unit, rule = unit, "unit(x)"
        t0_ns += shift_ns
        time_axis = {"rule": "t0 += shift_ns; samples unchanged", "t0_ns": t0_ns,
                     "period_ns": period_ns, "shift_ns": shift_ns}

    else:
        values = _contiguous(samples, quality_policy)
        if operation == "derivative":
            order = parameters.get("order", 1)
            result = dsp.derivative(values, dt, order)
            suffix = "/s" if order == 1 else "/s²"
            out_unit, rule = f"{_compound(unit)}{suffix}", f"unit(x){suffix}"
            details = {"method": "central difference (2nd order), one-sided 2nd-order endpoints",
                       "order": order}
            warnings.append("Differentiation amplifies high-frequency noise; consider low-pass filtering first.")
        elif operation == "integral":
            initial = parameters.get("initial", 0.0)
            if not isinstance(initial, (int, float)) or not isfinite(initial):
                raise _error("initial must be a finite number")
            result = dsp.cumulative_integral(values, dt, initial)
            out_unit, rule = f"{_compound(unit)}·s", "unit(x)·s"
            details = {"method": "cumulative trapezoid", "initial": initial,
                       "definite_integral": dsp.definite_integral(values, dt)}
        elif operation == "detrend":
            mode = parameters.get("mode", "constant")
            result = dsp.detrend(values, mode)
            out_unit, rule = unit, "unit(x)"
            details = {"mode": mode}
        elif operation == "normalize":
            mode = parameters.get("mode", "zscore")
            result = dsp.normalize(values, mode)
            out_unit, rule = "1", "dimensionless"
            details = {"mode": mode}
        elif operation == "filter":
            result, details = _filter(values, parameters, rate)
            out_unit, rule = unit, "unit(x)"
            if details["direction"] == "zero_phase":
                warnings.append("Zero-phase filtering is non-causal and must not be used to claim real-time behaviour.")
        elif operation == "decimate":
            factor = parameters.get("factor")
            result, details = dsp.decimate(values, factor, rate, parameters.get("taps", 63))
            out_unit, rule = unit, "unit(x)"
            period_ns *= factor
            time_axis = {"rule": "period *= factor; anti-alias FIR applied first",
                         "t0_ns": t0_ns, "period_ns": period_ns}
        else:
            factor = parameters.get("factor")
            if type(factor) is not int or period_ns % (factor or 1):
                raise _error("upsampling factor must divide the sample period in integer nanoseconds")
            if type(factor) is int and (len(values) - 1) * factor + 1 > MAX_OUTPUT_SAMPLES:
                raise AnalysisError("ANALYSIS_RESOURCE_LIMIT",
                                    f"Upsampled output would exceed {MAX_OUTPUT_SAMPLES} samples")
            result = dsp.upsample_linear(values, factor)
            out_unit, rule = unit, "unit(x)"
            period_ns //= factor
            details = {"method": "linear interpolation", "factor": factor}
            time_axis = {"rule": "period /= factor; linear interpolation between samples",
                         "t0_ns": t0_ns, "period_ns": period_ns}
            warnings.append("Interpolation adds no information above the original Nyquist frequency.")
        output = []
        failures = 0
        for value in result:
            value, quality = dsp.to_float32_quality(value)
            failures += quality != 0
            output.append((value, quality))
        if failures:
            warnings.append(f"{failures} samples overflowed float32 and were marked DECODE_ERROR")

    if all(quality in _FAILED for _, quality in output):
        raise AnalysisError("ANALYSIS_NO_VALID_SAMPLES", "Operation produced no valid samples")
    return {
        "values": output, "unit": out_unit, "t0_ns": t0_ns, "period_ns": period_ns,
        "unit_rule": rule, "time_axis": time_axis, "details": details, "warnings": warnings,
    }


def _filter(values, parameters, rate):
    family = parameters.get("family", "iir")
    kind = parameters.get("kind")
    if kind not in dsp.FILTER_KINDS:
        raise _error(f"filter kind must be one of {dsp.FILTER_KINDS}")
    direction = parameters.get("direction", "causal")
    initial = parameters.get("initial", "steady")
    cutoff = parameters.get("cutoff_hz")
    if family == "fir":
        if kind == "notch":
            raise _error("notch is an IIR filter")
        taps = parameters.get("taps", 63)
        coefficients = dsp.fir_design(kind, cutoff, rate, taps)
        design = {"type": "fir", "taps": coefficients}
        delay = (taps - 1) / 2 / rate if direction == "causal" else 0.0
        record = {"family": "fir_windowed_sinc", "window": "hamming", "taps": taps,
                  "coefficients": coefficients}
    elif family == "iir":
        order = parameters.get("order", 2)
        sections = dsp.iir_design(kind, cutoff, rate, order, parameters.get("q"))
        design = {"type": "iir", "sections": sections}
        delay = None
        record = {"family": "butterworth" if kind in ("lowpass", "highpass") else "rbj_biquad",
                  "order": order, "q": parameters.get("q"),
                  "sections": [{"b": b, "a": a} for b, a in sections]}
    else:
        raise _error("filter family must be 'fir' or 'iir'")
    result, padding = dsp.apply_filter(design, values, direction=direction, initial=initial)
    return result, {**record, "kind": kind, "cutoff_hz": cutoff, "direction": direction,
                    "initial_state": initial, "group_delay_s": delay, **padding}


def derivation(operation, parameters, sources, outcome):
    return {
        "derived_signal_id": str(uuid4()),
        "operation": operation,
        "operation_version": TRANSFORM_VERSION,
        "parameters": parameters,
        "source_refs": [{
            "dataset_id": item["dataset_id"], "manifest_hash": item["manifest_hash"],
            "channel_id": item["channel_id"], "from_sample_index": item["first"],
            "sample_count": item["count"],
        } for item in sources],
        "unit_rule": outcome["unit_rule"],
        "time_axis": outcome["time_axis"],
        "details": outcome["details"],
        "warnings": outcome["warnings"],
    }
