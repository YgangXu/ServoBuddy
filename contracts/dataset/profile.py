"""MVP-0 Dataset profile gate.

Only the simulator uniform float32 profile is accepted. Async, multi-rate,
irregular, and multi-clock inputs return ``DATASET_PROFILE_UNSUPPORTED``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

MVP0_PROFILE_ID = "simulator.uniform.float32.v0"


class DatasetProfileUnsupported(Exception):
    code = "DATASET_PROFILE_UNSUPPORTED"

    def __init__(self, message: str) -> None:
        super().__init__(message)


@dataclass(frozen=True)
class UniformProfile:
    profile_id: str
    clock_kind: str
    time_unit: str
    clock_domains: tuple[str, ...]
    rates_hz: tuple[float, ...]
    channel_dtypes: tuple[str, ...]
    regular: bool = True


def require_mvp0_uniform_profile(profile: UniformProfile) -> None:
    """Accept one monotonic clock, one rate, and float32 channels."""

    if profile.profile_id != MVP0_PROFILE_ID:
        raise DatasetProfileUnsupported("profile_id is not simulator.uniform.float32.v0")
    if profile.clock_kind != "monotonic":
        raise DatasetProfileUnsupported("time base kind must be monotonic")
    if profile.time_unit != "ns":
        raise DatasetProfileUnsupported("time unit must be ns")
    if len(profile.clock_domains) != 1 or not profile.clock_domains[0]:
        raise DatasetProfileUnsupported("MVP-0 requires exactly one clock domain")
    if not profile.regular:
        raise DatasetProfileUnsupported("irregular sampling is not supported")
    if len(profile.rates_hz) != 1 or not _one_positive_rate(profile.rates_hz[0]):
        raise DatasetProfileUnsupported("MVP-0 requires exactly one positive sample rate")
    if not profile.channel_dtypes or any(dtype != "float32" for dtype in profile.channel_dtypes):
        raise DatasetProfileUnsupported("every channel dtype must be float32")


def _one_positive_rate(rate_hz: float) -> bool:
    if isinstance(rate_hz, bool) or not isinstance(rate_hz, (int, float)):
        return False
    return math.isfinite(float(rate_hz)) and float(rate_hz) > 0
