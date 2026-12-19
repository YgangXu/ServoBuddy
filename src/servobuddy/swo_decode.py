"""MCUViewer 1.1.0 SWO ITM decoder for Trace Viewer."""

TRACE_OP_IS_OVERFLOW = lambda code: code == 0x70
TRACE_OP_IS_LOCAL_TIME = lambda code: (code & 0x0F) == 0x00 and (code & 0x70) != 0x00
TRACE_OP_IS_SW_SOURCE = lambda code: (code & 0x03) != 0x00 and (code & 0x04) == 0x00
TRACE_OP_GET_CONTINUATION = lambda code: code & 0x80
TRACE_TIMEOUT_1 = 0xD0
TRACE_TIMEOUT_2 = 0xE0
TRACE_TIMEOUT_3 = 0xF0
TRACE_OP_IS_EXTENSION = lambda code: (code & 0x0B) == 0x08

IDLE = 0
SOURCE_1B = 1
SOURCE_2B = 2
SOURCE_3B = 3
SOURCE_4B = 4
TIMESTAMP_HEADER = 5
TIMESTAMP_CONT = 6
SKIP = 7


class SwoDecoder:
    def __init__(self):
        self.state = IDLE
        self.source_size = 0
        self.awaiting = 0
        self.current_value = [0] * 10
        self.current_channel = [0] * 10
        self.previous = [0] * 10
        self.timestamp_bytes = []
        self.indicators = {
            "frames_total": 0,
            "sleep_cycles": 0,
            "error_frames_total": 0,
            "delayed_timestamp_1": 0,
            "delayed_timestamp_2": 0,
            "delayed_timestamp_3": 0,
        }
        self.entries = []

    def feed(self, payload):
        for code in payload:
            self.state = self._step(code)
        ready, self.entries = self.entries, []
        return ready

    def _step(self, code):
        self.awaiting = min(self.awaiting, 10)
        if self.state == IDLE:
            return self._idle(code)
        if self.state == SOURCE_1B:
            self.current_value[self.awaiting] = code
            if self.source_size == 0x01:
                self.awaiting += 1
                return IDLE
            return SOURCE_2B
        if self.state == SOURCE_2B:
            self.current_value[self.awaiting] |= code << 8
            if self.source_size == 0x02:
                self.awaiting += 1
                return IDLE
            return SOURCE_3B
        if self.state == SOURCE_3B:
            self.current_value[self.awaiting] |= code << 16
            return SOURCE_4B
        if self.state == SOURCE_4B:
            self.current_value[self.awaiting] |= code << 24
            self.awaiting += 1
            return IDLE
        if self.state == TIMESTAMP_HEADER:
            self.timestamp_bytes.append(code)
            if TRACE_OP_GET_CONTINUATION(code):
                return TIMESTAMP_CONT
            self._timestamp_end(False)
            return IDLE
        if self.state == TIMESTAMP_CONT:
            self.timestamp_bytes.append(code)
            if TRACE_OP_GET_CONTINUATION(code):
                return TIMESTAMP_CONT
            self._timestamp_end(False)
            return IDLE
        if self.state == SKIP:
            return SKIP if TRACE_OP_GET_CONTINUATION(code) else IDLE
        return IDLE

    def _idle(self, code):
        self.indicators["frames_total"] += 1
        if TRACE_OP_IS_SW_SOURCE(code):
            self.source_size = code & 0x03
            self.current_channel[self.awaiting] = (code & 0xF8) >> 3
            return SOURCE_1B
        if TRACE_OP_IS_LOCAL_TIME(code):
            self.timestamp_bytes = []
            if code == TRACE_TIMEOUT_1:
                self.indicators["delayed_timestamp_1"] += 1
            elif code == TRACE_TIMEOUT_2:
                self.indicators["delayed_timestamp_2"] += 1
            elif code == TRACE_TIMEOUT_3:
                self.indicators["delayed_timestamp_3"] += 1
            if TRACE_OP_GET_CONTINUATION(code):
                return TIMESTAMP_HEADER
            self.timestamp_bytes.append(code)
            self._timestamp_end(True)
            return IDLE
        if TRACE_OP_IS_EXTENSION(code):
            return SKIP if TRACE_OP_GET_CONTINUATION(code) else IDLE
        if TRACE_OP_IS_OVERFLOW(code):
            pass
        self.indicators["error_frames_total"] += 1
        return IDLE

    def _timestamp_end(self, header):
        if header:
            timestamp = (self.timestamp_bytes[0] & 0x7F) >> 4
        else:
            timestamp = 0
            for index, code in enumerate(self.timestamp_bytes):
                timestamp |= (code & 0x7F) << (7 * index)
        entry = list(self.previous)
        pending = self.awaiting
        index = 0
        while pending:
            pending -= 1
            channel = self.current_channel[index]
            if channel > 10 or index >= 9 or channel >= len(entry):
                self.indicators["error_frames_total"] += 1
                break
            entry[channel] = self.current_value[index]
            index += 1
        self.previous = entry
        self.entries.append((tuple(entry), timestamp))
        self.awaiting = 0


def encode_sources(values, timestamp=1):
    """Build one ITM packet group for tests and the fake probe."""
    payload = bytearray()
    for channel, value in values:
        raw = int(value) & 0xFFFFFFFF
        if raw <= 0xFF:
            payload.append(0x01 | (channel << 3))
            payload.append(raw)
        elif raw <= 0xFFFF:
            payload.append(0x02 | (channel << 3))
            payload.extend(raw.to_bytes(2, "little"))
        else:
            payload.append(0x03 | (channel << 3))
            payload.extend(raw.to_bytes(4, "little"))
    header = ((int(timestamp) & 0x7) << 4) or 0x10
    payload.append(header)
    return bytes(payload)
