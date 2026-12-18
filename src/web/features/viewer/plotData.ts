export type Mode = "Curve" | "Bar" | "Table" | "XY";
export interface Options {mode: Mode; xId: string; grid: boolean}
export const defaults: Options = {mode: "Curve", xId: "", grid: true};

export function decodeColumns(bytes: ArrayBuffer, ids: string[], count: number) {
  if (bytes.byteLength !== ids.length * count * 5) throw new Error("显示样本长度不匹配");
  const view = new DataView(bytes);
  const columns = new Map<string, number[]>();
  ids.forEach((id, col) => {
    const values = new Array<number>(count);
    for (let row = 0; row < count; row++) {
      const offset = (row * ids.length + col) * 5;
      const value = view.getFloat32(offset, true);
      values[row] = view.getUint8(offset + 4) === 0 && Number.isFinite(value) ? value : NaN;
    }
    columns.set(id, values);
  });
  return columns;
}

export function pairs(x: number[], y: number[]) {
  const points: [number, number][] = [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i])) points.push([x[i], y[i]]);
  }
  return points;
}

export function limits(values: number[]) {
  let min = Infinity, max = -Infinity;
  for (const n of values) {
    if (!Number.isFinite(n)) continue;
    min = Math.min(min, n);
    max = Math.max(max, n);
  }
  return min <= max ? [min, max] : [];
}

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
