"""MCUViewer 1.1.0 moving average of the measured sampling period."""


class MovingAverage:
    def __init__(self, samples=1000):
        self.samples = min(1000, max(1, samples))
        self.buffer = [0.0] * self.samples
        self.index = 0
        self.total = 0.0

    def filter(self, sample):
        self.total -= self.buffer[self.index]
        self.buffer[self.index] = sample
        self.total += sample
        self.index = (self.index + 1) % self.samples
        return self.total / self.samples
