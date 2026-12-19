/** MCUViewer 1.1.0 Trace Viewer statistics for one stopped channel. */

import {analogInterval, indexFromTime, type TimedSample} from "../analysis/intervalStats";

export interface DigitalStats {
  t0: number;
  t1: number;
  dt: number;
  Lmin: number;
  Lmax: number;
  Hmin: number;
  Hmax: number;
  fmin: number;
  fmax: number;
}

function bounds(values: readonly number[]) {
  if (!values.length) return {min: 0, max: 0};
  return {min: Math.min(...values), max: Math.max(...values)};
}

/** MCUViewer held-sample window. Equal indices return the whole buffer. */
export function heldWindow(samples: readonly TimedSample[], start: number, end: number, selectRange: boolean): TimedSample[] {
  if (!selectRange || samples.length === 0) return [...samples];
  const times = samples.map(sample => sample.time);
  const from = indexFromTime(times, Math.min(start, end)) + 1;
  const to = indexFromTime(times, Math.max(start, end)) + 1;
  if (from === to) return [...samples];
  return samples.slice(Math.min(from, to), Math.max(from, to));
}

function span(samples: readonly TimedSample[], start: number, end: number, selectRange: boolean) {
  const t0 = selectRange ? Math.min(start, end) : (samples[0]?.time ?? 0);
  const t1 = selectRange ? Math.max(start, end) : (samples[samples.length - 1]?.time ?? 0);
  return {t0, t1, dt: t1 - t0};
}

/** Drop the leading and trailing constant runs, then measure low, high, and frequency. */
export function traceDigitalStats(samples: readonly TimedSample[], start: number, end: number, selectRange: boolean): DigitalStats | null {
  const chosen = heldWindow(samples, start, end, selectRange);
  if (chosen.length < 2) return null;
  const {t0, t1, dt} = span(samples, start, end, selectRange);
  let first = 1;
  while (first < chosen.length && chosen[first].value === chosen[0].value) first++;
  let last = chosen.length - 2;
  while (last > 0 && chosen[last].value === chosen[chosen.length - 1].value) last--;
  const low: number[] = [];
  const high: number[] = [];
  if (first < chosen.length && last >= 0) {
    let state = chosen[first].value;
    let edge = chosen[first].time;
    for (let index = first; index <= last; index++) {
      const sample = chosen[index];
      if (sample.value !== state && edge < sample.time) {
        (sample.value > 0 ? low : high).push(sample.time - edge);
        edge = sample.time;
        state = sample.value;
      }
    }
  }
  const lowBounds = bounds(low);
  const highBounds = bounds(high);
  const frequencies: number[] = [];
  const pairs = Math.min(low.length, high.length);
  for (let index = 0; index < pairs; index++) {
    const period = low[index] + high[index];
    if (period > 0) frequencies.push(1 / period);
  }
  const freq = bounds(frequencies);
  return {
    t0, t1, dt,
    Lmin: lowBounds.min, Lmax: lowBounds.max,
    Hmin: highBounds.min, Hmax: highBounds.max,
    fmin: freq.min, fmax: freq.max,
  };
}

export function traceAnalogStats(samples: readonly TimedSample[], start: number, end: number, selectRange: boolean) {
  return analogInterval(samples, start, end, selectRange);
}
