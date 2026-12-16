"""A1 Gate 2: fixed analytical vectors for time-domain statistics and quality policy."""

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from servobuddy.signal_analysis import (
    DEFINITIONS, AnalysisError, statistics,
)


def pairs(*values, quality=0):
    return [(value, quality) for value in values]


class A1StatisticsVectors(unittest.TestCase):
    def test_sb_m0_anl_002_constant_series(self):
        result = statistics(pairs(4, 4, 4, 4), variance_mode="population", unit="A")
        self.assertEqual(result["mean"], 4)
        self.assertEqual(result["median"], 4)
        self.assertEqual(result["minimum"], 4)
        self.assertEqual(result["maximum"], 4)
        self.assertEqual(result["peak"], 4)
        self.assertEqual(result["peak_to_peak"], 0)
        self.assertEqual(result["rms"], 4)
        self.assertEqual(result["variance"], 0)
        self.assertEqual(result["standard_deviation"], 0)
        # Moment ratios are 0/0 for a constant series: undefined, never reported as 0.
        self.assertIsNone(result["skewness"])
        self.assertIsNone(result["kurtosis_excess"])
        self.assertEqual(result["crest_factor"], 1)
        self.assertEqual(result["valid_samples"], 4)
        self.assertEqual(result["excluded_samples"], 0)
        mean_entry = next(item for item in result["metrics"] if item["name"] == "mean")
        self.assertEqual(mean_entry["unit"], "A")
        self.assertEqual(mean_entry["definition_id"], DEFINITIONS["mean"])

    def test_sb_m0_anl_002_symmetric_and_signed_series(self):
        result = statistics(pairs(1, -1, 3, -3), variance_mode="population")
        self.assertEqual(result["mean"], 0)
        self.assertEqual(result["median"], 0)
        self.assertEqual(result["variance"], 5)
        self.assertEqual(result["standard_deviation"], math.sqrt(5))
        self.assertEqual(result["rms"], math.sqrt(5))
        self.assertEqual(result["peak"], 3)
        self.assertEqual(result["peak_to_peak"], 6)
        self.assertEqual(result["skewness"], 0.0)
        # Excess kurtosis of {-3,-1,1,3}: m4=41, m2=5 → 41/25 - 3 = -1.36
        self.assertAlmostEqual(result["kurtosis_excess"], 41 / 25 - 3)

    def test_sb_m0_anl_002_population_vs_sample_variance(self):
        samples = pairs(1, 2, 3)
        population = statistics(samples, variance_mode="population")
        sample = statistics(samples, variance_mode="sample")
        self.assertEqual(population["variance"], 2 / 3)
        self.assertEqual(sample["variance"], 1.0)
        self.assertEqual(population["variance_mode"], "population")
        self.assertEqual(sample["variance_mode"], "sample")
        self.assertIn("N-1", next(
            item["definition_id"] for item in sample["metrics"] if item["name"] == "variance"
        ))

    def test_sb_m0_anl_002_pulse_and_median(self):
        result = statistics(pairs(0, 0, 10, 0, 0), variance_mode="population")
        self.assertEqual(result["median"], 0)
        self.assertEqual(result["maximum"], 10)
        self.assertEqual(result["peak"], 10)
        self.assertEqual(result["mean"], 2)

    def test_sb_m0_anl_002_quality_and_nonfinite_excluded(self):
        samples = [(1, 0), (-1, 0), (3, 0), (-3, 0), (999, 2), (float("nan"), 0), (float("inf"), 0)]
        result = statistics(samples, variance_mode="population")
        self.assertEqual(result["mean"], 0)
        self.assertEqual(result["variance"], 5)
        self.assertEqual((result["valid_samples"], result["excluded_samples"]), (4, 3))
        self.assertEqual(result["nonfinite_samples"], 2)
        self.assertEqual(result["quality_counts"]["2"], 1)
        self.assertEqual(result["total_samples"], 7)

    def test_sb_m0_anl_002_quality_policy_include_saturated(self):
        samples = [(1.0, 0), (2.0, 2), (3.0, 1)]
        result = statistics(
            samples, variance_mode="population",
            quality_policy={"include_codes": [0, 2], "exclude_codes": [1, 3, 4]},
        )
        self.assertEqual(result["valid_samples"], 2)
        self.assertEqual(result["mean"], 1.5)
        self.assertEqual(result["quality_policy"]["include_codes"], [0, 2])

    def test_sb_m0_anl_017_all_invalid_and_insufficient(self):
        with self.assertRaises(AnalysisError) as empty:
            statistics([(1, 1), (2, 1)], variance_mode="population")
        self.assertEqual(empty.exception.code, "ANALYSIS_NO_VALID_SAMPLES")
        with self.assertRaises(AnalysisError) as single:
            statistics([(1.0, 0)], variance_mode="sample")
        self.assertEqual(single.exception.code, "ANALYSIS_INSUFFICIENT_SAMPLES")
        with self.assertRaises(ValueError):
            statistics(pairs(1, 2), variance_mode="ambiguous")

    def test_sb_m0_anl_004_repeatability(self):
        samples = pairs(1.25, -0.5, 2.0, -1.75, 0.0)
        first = statistics(samples, variance_mode="sample")
        second = statistics(samples, variance_mode="sample")
        self.assertEqual(first["metrics"], second["metrics"])
        self.assertEqual(first["skewness"], second["skewness"])
        self.assertEqual(first["kurtosis_excess"], second["kurtosis_excess"])

    def test_sb_m0_anl_002_skewness_known_triangle(self):
        # Values 1,2,3 → mean=2, m2=2/3, m3=0 → skewness 0
        result = statistics(pairs(1, 2, 3), variance_mode="population")
        self.assertEqual(result["skewness"], 0.0)
        # Right-skewed: 1,1,1,5
        skewed = statistics(pairs(1, 1, 1, 5), variance_mode="population")
        self.assertGreater(skewed["skewness"], 0)
        self.assertGreater(skewed["kurtosis_excess"], -3)
