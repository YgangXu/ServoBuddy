"""Integration checks against the installed-in-workspace product entry points."""

import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

import dataset_prototype  # Makes src importable for the existing test entry point.
from servobuddy.data_engine import Simulator, Stream
from servobuddy.dataset import DatasetStore


class LocalDataEngineTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = DatasetStore(self.directory)
        self.stream = Stream(Simulator(), str(uuid4()))
        self.stream.start()

    def tearDown(self):
        if self.stream.state == "streaming":
            self.stream.stop()

    def test_sb_m0_eng_006_and_api_003_record_finalize_replay_after_restart(self):
        slow = self.stream.subscribe(capacity=1)
        monitor = self.stream.subscribe()
        self.stream.step(2)
        self.assertEqual(monitor.latest()[0], 1)
        self.stream.start_recording(self.store)
        self.stream.step(2)
        self.stream.step(2)
        dataset_id = self.stream.stop_recording()
        self.stream.step(2)
        self.assertEqual(monitor.latest()[0], 7)
        self.assertEqual(slow.latest()[0], 7)
        self.assertEqual(slow.dropped, 3)
        self.stream.stop()
        self.assertTrue(monitor.stopped)

        reopened = DatasetStore(self.directory)
        reopened.recover()
        self.assertEqual(reopened.status(dataset_id), "complete")
        self.assertEqual(list(reopened.replay(dataset_id)), [
            (index, index * 1_000_000, ((index / 4, 0), (-index / 8, 0)))
            for index in range(2, 6)
        ])

        chunk = self.directory / dataset_id / "chunks" / "00000000.bin"
        chunk.write_bytes(chunk.read_bytes()[:-1])
        reopened.recover()
        reopened.recover()
        self.assertEqual(reopened.status(dataset_id), "corrupt")
        self.assertTrue(chunk.exists())
        with self.assertRaisesRegex(ValueError, "not complete"):
            list(reopened.replay(dataset_id))

    def test_sb_m0_eng_002_disk_failure_never_publishes_a_dataset(self):
        monitor = self.stream.subscribe()
        self.stream.start_recording(self.store)
        writer = self.stream.recording.writer
        chunk = writer.staging / "chunks" / "00000000.bin"
        chunk.write_bytes(b"existing diagnostic bytes")
        self.stream.step(2)
        with self.assertRaises(FileExistsError):
            self.stream.stop_recording()
        self.assertEqual(self.store.status(writer.dataset_id), "incomplete")
        self.assertFalse(writer.destination.exists())
        self.assertEqual(chunk.read_bytes(), b"existing diagnostic bytes")
        self.stream.step(2)
        self.assertEqual(monitor.latest()[0], 3)

    def test_sb_m0_eng_003_slow_recording_does_not_block_monitor(self):
        from threading import Event
        from unittest.mock import patch

        stream = Stream(Simulator(), str(uuid4()), recording_capacity=1)
        stream.start()
        monitor = stream.subscribe()
        stream.start_recording(self.store)
        writer = stream.recording.writer
        entered = Event()
        release = Event()
        append = writer.append

        def delayed_write(batch):
            entered.set()
            if not release.wait(5):
                raise TimeoutError("Writer was not released")
            append(batch)

        with patch.object(writer, "append", side_effect=delayed_write):
            try:
                stream.step(2)
                self.assertTrue(entered.wait(5))
                stream.step(2)
                self.assertEqual(monitor.latest()[0], 3)
            finally:
                release.set()
            with self.assertRaisesRegex(ValueError, "queue overflow"):
                stream.stop_recording()
        stream.stop()
        self.assertEqual(self.store.status(writer.dataset_id), "incomplete")
        self.assertFalse(writer.destination.exists())
