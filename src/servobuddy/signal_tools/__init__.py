"""V1.5 signal-analysis algorithms. UI and dataset persistence stay outside this package."""

from .dispatch import PLANNED, READY, execute

__all__ = ["PLANNED", "READY", "execute"]
