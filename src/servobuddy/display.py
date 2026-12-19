"""Bounded DisplayFrame projection shared by live acquisition and replay."""

from threading import Lock
from uuid import uuid4

from .sample_ring import SampleRing


WINDOW = 2048
POINTS_PER_CHANNEL = 128
MAX_MESSAGE_BYTES = 96 * 1024


class DisplayHistory:
    def __init__(self, capacity=WINDOW):
        if not isinstance(capacity, int) or capacity < 1:
            raise ValueError("capacity must be positive")
        self.capacity = capacity
        self.lock = Lock()
        self._ring = SampleRing(capacity)
        self.sequence = 0
        self.coalesced_samples = 0

    def append(self, samples):
        with self.lock:
            self.coalesced_samples += self._ring.extend(samples)
            self.sequence += 1

    def snapshot(self):
        with self.lock:
            return self.sequence, self._ring.snapshot()

    def exact(self, index):
        with self.lock:
            return self._ring.exact(index)


def display_frame(stream_id, sequence, channel_ids, samples, values_ref, *, accepted=(0,)):
    """Project ?8.10 metadata plus the ?8.6 per-channel referenced summaries."""
    width = max(1, (len(samples) + POINTS_PER_CHANNEL - 1) // POINTS_PER_CHANNEL)
    quality = {"missing_count": 0, "saturated_count": 0, "clock_uncertain_count": 0}
    counters = {1: "missing_count", 2: "saturated_count", 4: "clock_uncertain_count"}
    for _, _, row in samples:
        for _, code in row:
            if code in counters:
                quality[counters[code]] += 1
    first, start, _ = samples[0]
    last, end, _ = samples[-1]
    shared = {
        "stream_id": stream_id, "first_sample_index": first, "last_sample_index": last,
        "time_start_ns": start, "time_end_ns": end,
    }
    envelopes = []
    for column, channel_id in enumerate(channel_ids):
        points = []
        for offset in range(0, len(samples), width):
            bucket = samples[offset:offset + width]
            values = [row[column][0] for _, _, row in bucket if row[column][1] in accepted]
            contiguous = bucket[-1][0] - bucket[0][0] + 1 == len(bucket)
            points.append({
                "sample_index": bucket[0][0],
                "min": min(values) if values and contiguous and len(values) == len(bucket) else None,
                "max": max(values) if values and contiguous and len(values) == len(bucket) else None,
            })
        envelopes.append({
            **shared, "frame_sequence": sequence, "channel_id": channel_id,
            "render_mode": "min_max_envelope", "points": points,
        })
    return {
        **shared, "frame_id": sequence, "channel_ids": list(channel_ids),
        "decimation": {"method": "min_max_envelope", "source_samples": len(samples),
                       "display_points": len(envelopes[0]["points"]) if envelopes else 0},
        "quality_summary": quality, "values_ref": values_ref,
    }, envelopes


class FrameBuffers:
    """A short-lived, bounded set of immutable display payloads."""

    def __init__(self):
        self.lock = Lock()
        self.buffers = {}

    def frame(self, stream_id, sequence, channels, samples):
        if not samples:
            return None
        token = uuid4().hex
        metadata, envelopes = display_frame(stream_id, sequence, channels, samples, token)
        with self.lock:
            self.buffers[token] = envelopes
            while len(self.buffers) > 24:
                del self.buffers[next(iter(self.buffers))]
        return metadata

    def get(self, token):
        with self.lock:
            return self.buffers.get(token)
