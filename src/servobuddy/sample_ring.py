"""Fixed-capacity monitor rows. The owning history serializes access."""


class SampleRing:
    def __init__(self, capacity):
        if capacity < 1:
            raise ValueError("capacity must be positive")
        self._rows = [None] * capacity
        self._next = 0
        self._size = 0
        self._snapshot = ()

    def extend(self, rows):
        capacity = len(self._rows)
        count = len(rows)
        if not count:
            return 0
        evicted = max(0, self._size + count - capacity)
        if count >= capacity:
            self._rows[:] = rows[-capacity:]
            self._next = 0
        else:
            split = min(count, capacity - self._next)
            self._rows[self._next:self._next + split] = rows[:split]
            if split < count:
                self._rows[:count - split] = rows[split:]
            self._next = (self._next + count) % capacity
        self._size = min(capacity, self._size + count)
        self._snapshot = None
        return evicted

    def snapshot(self):
        if self._snapshot is None:
            if self._size < len(self._rows):
                self._snapshot = tuple(self._rows[:self._size])
            else:
                self._snapshot = tuple(self._rows[self._next:] + self._rows[:self._next])
        return self._snapshot

    def exact(self, index):
        # Batch drops leave holes. Search logical order, not index modulo capacity.
        capacity = len(self._rows)
        start = self._next - self._size
        lo, hi = 0, self._size
        while lo < hi:
            mid = (lo + hi) // 2
            row = self._rows[(start + mid) % capacity]
            if row[0] == index:
                return row
            if row[0] < index:
                lo = mid + 1
            else:
                hi = mid
        return None
