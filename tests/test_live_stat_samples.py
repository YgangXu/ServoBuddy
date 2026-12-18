"""Raw display-history reads used by stopped-chart interval statistics."""

import tempfile
import unittest

from servobuddy.monitor_application import MonitorApplication


class LiveStatSampleTests(unittest.TestCase):
    def test_live_samples_reads_one_channel_from_display_history(self):
        app = MonitorApplication(tempfile.mkdtemp())
        try:
            current = app.source.channels[1][0]
            app.history.append([
                (index, 1_000_000 * index, ((0.0, 0), (float(index), 0)))
                for index in range(4)
            ])
            channels, _time_base, rows = app.live_samples(1, 2, current)
            self.assertEqual(channels, [current])
            self.assertEqual([row[0][0] for row in rows], [1.0, 2.0])
            self.assertEqual([row[0][1] for row in rows], [0, 0])
            _channels, _time_base, missing = app.live_samples(10, 1, current)
            self.assertEqual(missing[0][0][1], 1)
            with self.assertRaises(ValueError):
                app.live_samples(0, 0, current)
            with self.assertRaises(ValueError):
                app.live_samples(0, 1, "missing")
        finally:
            app.close()


if __name__ == "__main__":
    unittest.main()
