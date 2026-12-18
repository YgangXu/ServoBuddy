/**
 * Analog interval statistics from MCUViewer 1.1.0.
 * Statistics::calculateResults and ScrollingBuffer::getIndexFromvalue /
 * getLinearData. The +1 is the held-sample period: a sample belongs to the
 * time until the next sample. Equal indices return the whole buffer, which
 * is how "select range" off (stored 0,0) analyzes the run.
 * This buffer is linear, so a dragged rectangle is ordered and does not wrap.
 */

export interface TimedSample {
  time: number;
  value: number;
}

export interface AnalogStats {
  t0: number;
  t1: number;
  dt: number;
  min: number;
  max: number;
  mean: number;
  stddev: number;
  count: number;
}

/** First index with time[i] <= value < time[i + 1]. The last sample matches anything at or after it. */
export function indexFromTime(times: readonly number[], value: number): number {
  const size = times.length;
  if (size === 0) return 0;
  for (let index = 0; index < size; index++) {
    if (index + 1 >= size) return size - 1;
    if (value >= times[index] && value < times[index + 1]) return index;
  }
  return 0;
}

function summarize(values: readonly number[]): Pick<AnalogStats, "min" | "max" | "mean" | "stddev" | "count"> {
  const count = values.length;
  if (count === 0) return {min: 0, max: 0, mean: 0, stddev: 0, count: 0};
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  const mean = sum / count;
  let variance = 0;
  for (const value of values) variance += (value - mean) * (value - mean);
  variance /= count;
  return {min, max, mean, stddev: Math.sqrt(variance), count};
}

export function analogInterval(
  samples: readonly TimedSample[],
  start: number,
  end: number,
  selectRange: boolean,
): AnalogStats {
  const values = samples.map(sample => sample.value);
  if (!selectRange) {
    const stats = summarize(values);
    const t0 = samples[0]?.time ?? 0;
    const t1 = samples[samples.length - 1]?.time ?? 0;
    return {t0, t1, dt: t1 - t0, ...stats};
  }
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const times = samples.map(sample => sample.time);
  const from = indexFromTime(times, lo) + 1;
  const to = indexFromTime(times, hi) + 1;
  const chosen = from === to ? values : values.slice(Math.min(from, to), Math.max(from, to));
  return {t0: lo, t1: hi, dt: hi - lo, ...summarize(chosen)};
}

export function formatAnalogStats(seriesName: string, stats: AnalogStats): string {
  const number = (value: number) => (Number.isFinite(value) ? value.toPrecision(6) : "—");
  const time = (value: number) => (Number.isFinite(value) ? value.toFixed(5) : "—");
  return [
    seriesName,
    `t0 ${time(stats.t0)} s`,
    `t1 ${time(stats.t1)} s`,
    `t1-t0 ${time(stats.dt)} s`,
    `min ${number(stats.min)}`,
    `max ${number(stats.max)}`,
    `mean ${number(stats.mean)}`,
    `stddev ${number(stats.stddev)}`,
  ].join(" · ");
}

const SAMPLE_STRIDE = 5;

/** Decode one samples-v0 page. Quality codes outside `accepted` are left out, matching the observe plot. */
export async function readSampleValues(
  readPage: (first: number, count: number) => Promise<ArrayBuffer>,
  first: number,
  count: number,
  timeBase: {t0_ns: number; period_ns: number},
  accepted: readonly number[],
): Promise<TimedSample[]> {
  const samples: TimedSample[] = [];
  const pageSize = 2048;
  for (let offset = 0; offset < count; offset += pageSize) {
    const pageCount = Math.min(pageSize, count - offset);
    const buffer = await readPage(first + offset, pageCount);
    if (buffer.byteLength !== pageCount * SAMPLE_STRIDE) {
      throw new Error("样本长度与请求范围不一致");
    }
    const view = new DataView(buffer);
    for (let byte = 0, index = first + offset; byte < buffer.byteLength; byte += SAMPLE_STRIDE, index++) {
      const quality = view.getUint8(byte + 4);
      if (!accepted.includes(quality)) continue;
      samples.push({
        time: (timeBase.t0_ns + index * timeBase.period_ns) / 1e9,
        value: view.getFloat32(byte, true),
      });
    }
  }
  return samples;
}
