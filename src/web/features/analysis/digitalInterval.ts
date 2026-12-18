import {limits} from "./limits";

// Ignore clipped pulses at both boundaries. Pair adjacent opposite widths
// within each uninterrupted run, never across a rejected sample.
export function digital(samples: readonly {time: number; value: number}[], period: number,
  threshold: number, range?: [number, number]) {
  const high: number[] = [], low: number[] = [], frequencies: number[] = [];
  let previous: boolean | undefined, last = -Infinity;
  let edge: number | undefined, width: number | undefined;
  let rising = 0, falling = 0;
  const start = range ? Math.min(...range) : -Infinity;
  const end = range ? Math.max(...range) : Infinity;
  for (const {time, value} of samples) {
    if (time < start || time > end) continue;
    if (!Number.isFinite(value) || time <= last || time - last > period * 1.5) {
      previous = edge = width = undefined;
    }
    if (!Number.isFinite(value)) continue;
    const state = value > threshold;
    if (previous !== undefined && previous !== state) {
      if (state) rising++; else falling++;
      if (edge !== undefined) {
        const duration = time - edge;
        (previous ? high : low).push(duration);
        if (width === undefined) width = duration;
        else {
          frequencies.push(1 / (width + duration));
          width = undefined;
        }
      }
      edge = time;
    }
    previous = state;
    last = time;
  }
  return {rising, falling, high: limits(high), low: limits(low), hz: limits(frequencies)};
}
