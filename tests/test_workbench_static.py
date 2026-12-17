"""Static hosting for the React workbench build output."""

from __future__ import annotations

import unittest
from pathlib import Path

from servobuddy.web_server import WORKBENCH_DIST, resolve_static


class WorkbenchStaticTests(unittest.TestCase):
    def test_resolve_workbench_index_when_built(self):
        if not (WORKBENCH_DIST / "index.html").is_file():
            self.skipTest("workbench dist not built in this environment")
        self.assertEqual(resolve_static("/workbench/")[0], "dist/index.html")
        self.assertEqual(resolve_static("/workbench")[0], "dist/index.html")

    def test_resolve_workbench_assets_and_reject_traversal(self):
        if not (WORKBENCH_DIST / "index.html").is_file():
            self.skipTest("workbench dist not built in this environment")
        assets = list((WORKBENCH_DIST / "assets").glob("index-*.js"))
        self.assertTrue(assets)
        resolved = resolve_static(f"/workbench/assets/{assets[0].name}")
        self.assertIsNotNone(resolved)
        self.assertTrue(resolved[0].endswith(assets[0].name))
        self.assertGreater(assets[0].stat().st_size, 96 * 1024)
        self.assertIsNone(resolve_static("/workbench/../index.html"))
        self.assertIsNone(resolve_static("/workbench/../../etc/passwd"))


class ClassicAnalysisRemovalTests(unittest.TestCase):
    def test_classic_routes_are_not_static_files(self):
        self.assertIsNone(resolve_static("/analysis"))
        self.assertIsNone(resolve_static("/analysis.js"))
        self.assertIsNone(resolve_static("/analysis.css"))
        self.assertIsNone(resolve_static("/analysis/workbench.js"))


if __name__ == "__main__":
    unittest.main()
