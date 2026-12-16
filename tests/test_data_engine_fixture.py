import unittest
from dataclasses import replace

from data_engine_fixture import Simulator, Stream


class DataEngineFixtureTests(unittest.TestCase):
    def setUp(self):
        self.source = Simulator()
        self.stream = Stream(self.source, t0_ns=100, period_ns=1000, recording_capacity=2)
        self.stream.start()

    def batch(self, first=0):
        return self.source.batch(self.stream.id, first, 2)

    def test_sb_m0_eng_001_batches_are_validated_before_fanout(self):
        self.stream.start_recording()
        monitor = self.stream.subscribe(1)
        original = self.batch()
        self.stream.submit(original)
        second = self.batch(2)
        for batch, reason in (
            (replace(second, quality_codes=b"\0\0\0\x05"), "BATCH_INVALID"),
            (replace(second, values=second.values[:-1]), "BATCH_INVALID"),
            (replace(second, produced_at="bad"), "BATCH_INVALID"),
            (replace(second, first_sample_index=3), "BATCH_SEQUENCE_DISCONTINUITY"),
        ):
            with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                self.stream.submit(batch)
            self.assertEqual(list(self.stream.recording), [original])
            self.assertEqual(self.stream.next_index, 2)
            self.assertEqual(monitor.received, 1)
        self.assertEqual(self.stream.recording_status, "incomplete")
        self.assertEqual(monitor.latest(), (1, 1100, ("speed", "current"), (1.0, -1.0), (0, 0)))

    def test_sb_m0_eng_003_display_isolation_and_recording_overflow(self):
        self.stream.start_recording()
        slow = self.stream.subscribe(1)
        other = self.stream.subscribe(3)
        for first in (0, 2, 4):
            self.stream.submit(self.batch(first))
        self.assertEqual([b.first_sample_index for b in self.stream.recording], [0, 2])
        self.assertEqual(self.stream.recording_high_water, 2)
        self.assertEqual(self.stream.recording_rejected_samples, 2)
        self.assertEqual(self.stream.recording_status, "incomplete")
        self.assertEqual(self.stream.events, ["BUFFER_OVERFLOW"])
        self.assertEqual((slow.received, slow.dropped), (3, 2))
        self.assertEqual((other.received, other.dropped), (3, 0))
        self.assertEqual(slow.latest(), other.latest())
        self.stream.submit(self.batch(6))
        self.assertEqual(slow.latest()[0], 7)
        self.assertEqual(len(self.stream.recording), 2)

    def test_sb_m0_eng_005_stop_and_reconnect(self):
        monitor = self.stream.subscribe(1)
        self.stream.submit(self.batch())
        self.stream.stop()
        self.assertTrue(monitor.stopped)
        with self.assertRaisesRegex(ValueError, "STREAM_NOT_RUNNING"):
            self.stream.submit(self.batch(2))
        replacement = Stream(self.source, t0_ns=200, period_ns=1000, recording_capacity=2)
        replacement.start()
        self.assertNotEqual(replacement.id, self.stream.id)
        new_monitor = replacement.subscribe(1)
        replacement.submit(self.source.batch(replacement.id, 0, 2))
        self.assertEqual(new_monitor.latest()[1], 1200)
        self.assertEqual(monitor.received, 1)
        with self.assertRaisesRegex(ValueError, "BATCH_SOURCE_MISMATCH"):
            replacement.submit(self.batch(2))


    def test_sb_m0_eng_006_recording_has_independent_lifecycle(self):
        monitor = self.stream.subscribe(1)
        self.stream.submit(self.batch())
        self.assertEqual(monitor.latest()[0], 1)
        self.assertEqual(self.stream.recording_status, "idle")
        self.assertFalse(self.stream.recording)

        self.stream.start_recording()
        self.stream.submit(self.batch(2))
        self.stream.stop_recording()
        self.assertEqual(self.stream.state, "streaming")
        self.assertFalse(monitor.stopped)
        self.stream.submit(self.batch(4))
        self.assertEqual(monitor.latest()[0], 5)
        self.assertEqual([batch.first_sample_index for batch in self.stream.recording], [2])

        self.stream.start_recording()
        self.stream.submit(self.batch(6))
        self.stream.stop()
        self.assertTrue(monitor.stopped)
        self.assertEqual(self.stream.recording_status, "stopped")
        self.assertEqual([batch.first_sample_index for batch in self.stream.recording], [6])
