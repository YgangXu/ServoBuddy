"""Shared tool-contract constants and parameter guards.

Frontend ParameterSchema / validateClient must stay aligned with these values.
Backend remains the trusted validator — never rely on UI checks alone.
"""

from .signal_analysis import MAX_FFT
from .signal_processing import FILTER_KINDS, IIR_ORDERS, MAX_FIR_TAPS

TOOL_EXECUTION_MODES = ("client", "server", "worker")
FILTER_DIRECTIONS = ("causal", "zero_phase")
FFT_NFFT_MIN = 16


def assert_nfft(nfft):
    if type(nfft) is not int or not FFT_NFFT_MIN <= nfft <= MAX_FFT or nfft & (nfft - 1):
        raise ValueError(
            f"nfft must be a power-of-two integer in {FFT_NFFT_MIN}..{MAX_FFT}",
        )


def assert_filter_parameters(parameters, *, rate_hz=None):
    """Validate transform filter parameters before design/apply."""
    if not isinstance(parameters, dict):
        raise ValueError("parameters must be an object")
    family = parameters.get("family", "iir")
    kind = parameters.get("kind")
    direction = parameters.get("direction", "causal")
    if family not in ("fir", "iir"):
        raise ValueError("filter family must be 'fir' or 'iir'")
    if kind not in FILTER_KINDS:
        raise ValueError(f"filter kind must be one of {FILTER_KINDS}")
    if kind == "notch" and family != "iir":
        raise ValueError("notch is an IIR filter")
    if direction not in FILTER_DIRECTIONS:
        raise ValueError(f"direction must be one of {FILTER_DIRECTIONS}")
    if family == "fir":
        taps = parameters.get("taps", 63)
        if type(taps) is not int or taps < 3 or taps % 2 == 0 or taps > MAX_FIR_TAPS:
            raise ValueError(f"FIR taps must be an odd integer in 3..{MAX_FIR_TAPS}")
    else:
        order = parameters.get("order", 2)
        if kind in ("lowpass", "highpass") and order not in IIR_ORDERS:
            raise ValueError(f"IIR order must be one of {IIR_ORDERS}")
        if kind in ("bandpass", "bandstop", "notch") and order != 2:
            raise ValueError("band/notch IIR filters require order 2")
        if kind == "notch":
            q = parameters.get("q")
            if isinstance(q, bool) or not isinstance(q, (int, float)) or not 0.1 <= float(q) <= 1000:
                raise ValueError("notch requires q in [0.1, 1000]")
    cutoff = parameters.get("cutoff_hz")
    if rate_hz is not None and rate_hz > 0:
        nyquist = rate_hz / 2
        if kind in ("bandpass", "bandstop"):
            if (not isinstance(cutoff, (list, tuple)) or len(cutoff) != 2
                    or not 0 < cutoff[0] < cutoff[1] < nyquist):
                raise ValueError("band edges must satisfy 0 < f_lo < f_hi < Nyquist")
        else:
            value = cutoff[0] if isinstance(cutoff, (list, tuple)) and len(cutoff) == 1 else cutoff
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 < value < nyquist:
                raise ValueError("cutoff must satisfy 0 < f < Nyquist")


def contract_snapshot():
    """Machine-readable snapshot for schema / frontend contract tests."""
    return {
        "max_nfft": MAX_FFT,
        "fft_nfft_min": FFT_NFFT_MIN,
        "iir_orders": list(IIR_ORDERS),
        "max_fir_taps": MAX_FIR_TAPS,
        "filter_kinds": list(FILTER_KINDS),
        "filter_directions": list(FILTER_DIRECTIONS),
        "execution_modes": list(TOOL_EXECUTION_MODES),
    }
