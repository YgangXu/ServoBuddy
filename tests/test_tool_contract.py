"""Contract guards shared by frontend schema and backend validators."""

from __future__ import annotations

import unittest

from servobuddy.tool_contract import (
    assert_filter_parameters,
    assert_nfft,
    contract_snapshot,
)
from servobuddy.transforms import check_parameters


class ToolContractTests(unittest.TestCase):
    def test_snapshot_limits(self):
        snap = contract_snapshot()
        self.assertEqual(snap["max_nfft"], 8192)
        self.assertEqual(snap["iir_orders"], [2, 4, 6, 8])
        self.assertNotIn("forward", snap["filter_directions"])

    def test_nfft_must_be_power_of_two(self):
        assert_nfft(2048)
        with self.assertRaises(ValueError):
            assert_nfft(2000)
        with self.assertRaises(ValueError):
            assert_nfft(8)

    def test_filter_rejects_forward_direction(self):
        with self.assertRaises(ValueError):
            assert_filter_parameters({
                "family": "iir",
                "kind": "lowpass",
                "direction": "forward",
                "cutoff_hz": 50,
                "order": 4,
            }, rate_hz=1000)

    def test_filter_band_needs_two_edges(self):
        with self.assertRaises(ValueError):
            assert_filter_parameters({
                "family": "iir",
                "kind": "bandpass",
                "direction": "zero_phase",
                "cutoff_hz": 50,
                "order": 2,
            }, rate_hz=1000)
        assert_filter_parameters({
            "family": "iir",
            "kind": "bandpass",
            "direction": "zero_phase",
            "cutoff_hz": [20, 80],
            "order": 2,
        }, rate_hz=1000)

    def test_fir_taps_must_be_odd(self):
        with self.assertRaises(ValueError):
            check_parameters("filter", {
                "family": "fir",
                "kind": "lowpass",
                "direction": "causal",
                "cutoff_hz": 40,
                "taps": 64,
            }, rate_hz=1000)
        check_parameters("filter", {
            "family": "fir",
            "kind": "lowpass",
            "direction": "causal",
            "cutoff_hz": 40,
            "taps": 63,
        }, rate_hz=1000)

    def test_notch_requires_iir_and_q(self):
        with self.assertRaises(ValueError):
            assert_filter_parameters({
                "family": "fir",
                "kind": "notch",
                "direction": "zero_phase",
                "cutoff_hz": 50,
                "taps": 63,
                "q": 10,
            }, rate_hz=1000)
        with self.assertRaises(ValueError):
            assert_filter_parameters({
                "family": "iir",
                "kind": "notch",
                "direction": "zero_phase",
                "cutoff_hz": 50,
                "order": 2,
                "q": 0.01,
            }, rate_hz=1000)
        assert_filter_parameters({
            "family": "iir",
            "kind": "notch",
            "direction": "zero_phase",
            "cutoff_hz": 50,
            "order": 2,
            "q": 10,
        }, rate_hz=1000)

    def test_time_shift_requires_integer_ns(self):
        with self.assertRaises(ValueError):
            check_parameters("time_shift", {"shift_ns": 1.5})
        check_parameters("time_shift", {"shift_ns": 0})


if __name__ == "__main__":
    unittest.main()
