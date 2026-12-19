/** MCUViewer 1.1.0 Trace Viewer digital statistics. */
import {traceAnalogStats, traceDigitalStats} from "../../src/web/features/viewer/traceStats.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("trace digital statistics follow MCUViewer low, high, and frequency", () => {
  const samples = [
    {time: 0, value: 0},
    {time: 1, value: 0},
    {time: 2, value: 1},
    {time: 3, value: 1},
    {time: 4, value: 0},
    {time: 5, value: 0},
    {time: 6, value: 1},
    {time: 7, value: 1},
    {time: 8, value: 0},
  ];
  const stats = traceDigitalStats(samples, 0, 0, false);
  assert.ok(stats);
  assert.equal(stats.t0, 0);
  assert.equal(stats.t1, 8);
  assert.equal(stats.Lmin, 2);
  assert.equal(stats.Lmax, 2);
  assert.equal(stats.Hmin, 2);
  assert.equal(stats.Hmax, 2);
  assert.equal(stats.fmin, 0.25);
  assert.equal(stats.fmax, 0.25);
  assert.equal(traceDigitalStats(samples.slice(0, 1), 0, 0, false), null);
});

test("trace digital statistics match the MCUViewer fixture", () => {
  const samples = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0].map((time, index) => ({
    time,
    value: [0, 0, 1, 0, 1, 1, 0, 0, 0, 1][index],
  }));
  const stats = traceDigitalStats(samples, 0, 0, false);
  assert.ok(stats);
  assert.ok(Math.abs(stats.Lmin - 0.1) < 1e-9);
  assert.ok(Math.abs(stats.Lmax - 0.1) < 1e-9);
  assert.ok(Math.abs(stats.Hmin - 0.1) < 1e-9);
  assert.ok(Math.abs(stats.Hmax - 0.2) < 1e-9);
  assert.ok(Math.abs(stats.fmin - 5) < 1e-9);
  assert.ok(Math.abs(stats.fmax - 5) < 1e-9);
});

test("trace analog statistics use the selected range", () => {
  const samples = [
    {time: 0, value: 1},
    {time: 1, value: 3},
    {time: 2, value: 5},
    {time: 3, value: 7},
  ];
  const all = traceAnalogStats(samples, 0, 0, false);
  assert.equal(all.min, 1);
  assert.equal(all.max, 7);
  const ranged = traceAnalogStats(samples, 1, 2, true);
  assert.equal(ranged.t0, 1);
  assert.equal(ranged.t1, 2);
  assert.ok(ranged.count >= 1);
  const digital = traceDigitalStats([
    {time: 0, value: 0},
    {time: 1, value: 1},
    {time: 2, value: 0},
    {time: 3, value: 1},
    {time: 4, value: 0},
  ], 1, 3, true);
  assert.ok(digital);
  assert.equal(digital.t0, 1);
  assert.equal(digital.t1, 3);
});
