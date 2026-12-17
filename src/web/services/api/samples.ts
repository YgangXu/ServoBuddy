/** Dataset sample window and envelope helpers for Waveform Adapter. */

import {apiRequest} from "./client";

export interface EnvelopePoint {
  sample_index: number;
  min: number | null;
  max: number | null;
}

export interface DisplayFrame {
  first_sample_index: number;
  last_sample_index: number;
  time_start_ns: number;
  time_end_ns: number;
  decimation: {
    method: string;
    source_samples: number;
    display_points: number;
  };
}

export interface WaveformSeries {
  color: string;
  name?: string;
  points: EnvelopePoint[];
}

export const SAMPLE_PAGE = 2048;
export const SAMPLE_ROW_PAGE = 12;
const ENVELOPE_POINTS = 1024;

/** Classic QUALITY labels for binary sample rows. */
export const QUALITY_LABELS = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"] as const;

export interface SampleRow {
  index: number;
  time_ms: number;
  value: number;
  quality: number;
  qualityLabel: string;
}

/** Decode one page of raw samples (classic workbench loadRows). */
export async function fetchSampleRows(
  datasetId: string,
  channelId: string,
  fromSampleIndex: number,
  sampleCount: number,
  token: string,
  timeBase: {t0_ns: number; period_ns: number},
): Promise<SampleRow[]> {
  const buffer = await fetchSamplesBinary(
    datasetId,
    channelId,
    fromSampleIndex,
    sampleCount,
    token,
  );
  const view = new DataView(buffer);
  const rows: SampleRow[] = [];
  const available = Math.floor(buffer.byteLength / 5);
  for (let i = 0; i < Math.min(sampleCount, available); i++) {
    const offset = i * 5;
    const index = fromSampleIndex + i;
    const quality = view.getUint8(offset + 4);
    rows.push({
      index,
      time_ms: (timeBase.t0_ns + index * timeBase.period_ns) / 1e6,
      value: view.getFloat32(offset, true),
      quality,
      qualityLabel: QUALITY_LABELS[quality] ?? String(quality),
    });
  }
  return rows;
}

export async function fetchSamplesBinary(
  datasetId: string,
  channelId: string,
  fromSampleIndex: number,
  sampleCount: number,
  token: string,
): Promise<ArrayBuffer> {
  const response = await fetch(
    `/api/v1/datasets/${datasetId}/samples`
    + `?from_sample_index=${fromSampleIndex}`
    + `&sample_count=${sampleCount}`
    + `&channel_ids=${encodeURIComponent(channelId)}`,
    {headers: token ? {Authorization: `Bearer ${token}`} : {}},
  );
  if (!response.ok) {
    const problem = await response.json().catch(() => ({} as {error?: {message?: string}}));
    throw new Error(problem.error?.message || `读取样本失败 (${response.status})`);
  }
  return response.arrayBuffer();
}

export async function fetchEnvelope(
  datasetId: string,
  channelId: string,
  start: number,
  count: number,
  token: string,
  displayPoints = ENVELOPE_POINTS,
): Promise<EnvelopePoint[]> {
  const pages: number[] = [];
  for (let offset = 0; offset < count; offset += SAMPLE_PAGE) pages.push(offset);
  const buffers: ArrayBuffer[] = [];
  for (let i = 0; i < pages.length; i += 8) {
    const chunk = await Promise.all(pages.slice(i, i + 8).map(offset => fetchSamplesBinary(
      datasetId,
      channelId,
      start + offset,
      Math.min(SAMPLE_PAGE, count - offset),
      token,
    )));
    buffers.push(...chunk);
  }
  const width = Math.max(1, Math.ceil(count / displayPoints));
  const points: EnvelopePoint[] = [];
  let index = start;
  let low = Infinity;
  let high = -Infinity;
  let clean = true;
  for (const buffer of buffers) {
    const view = new DataView(buffer);
    for (let offset = 0; offset < buffer.byteLength; offset += 5, index++) {
      if (view.getUint8(offset + 4) === 0) {
        const value = view.getFloat32(offset, true);
        low = Math.min(low, value);
        high = Math.max(high, value);
      } else {
        clean = false;
      }
      if ((index - start + 1) % width === 0 || index === start + count - 1) {
        const first = index - ((index - start) % width);
        points.push({
          sample_index: first,
          min: clean && low <= high ? low : null,
          max: clean && low <= high ? high : null,
        });
        low = Infinity;
        high = -Infinity;
        clean = true;
      }
    }
  }
  return points;
}

export function buildFrame(
  timeBase: {t0_ns: number; period_ns: number},
  start: number,
  count: number,
  pointsLength: number,
): DisplayFrame {
  const {t0_ns: t0, period_ns: period} = timeBase;
  return {
    first_sample_index: start,
    last_sample_index: start + count - 1,
    time_start_ns: t0 + start * period,
    time_end_ns: t0 + (start + count - 1) * period,
    decimation: {
      method: "min_max_envelope",
      source_samples: count,
      display_points: pointsLength,
    },
  };
}

/** One series page row: FFT/correlation bins are numeric; STFT rows are [t, values[]]. */
export type SeriesBin = Array<number | number[]>;

export async function fetchSeriesPage(
  seriesRef: string,
  offset: number,
  count: number,
): Promise<{offset: number; total: number; bins: SeriesBin[]}> {
  return apiRequest(`${seriesRef}?offset=${offset}&count=${count}`);
}

export async function fetchAllSeriesBins(seriesRef: string, totalHint = 0): Promise<SeriesBin[]> {
  const bins: SeriesBin[] = [];
  let offset = 0;
  let total = totalHint || Number.POSITIVE_INFINITY;
  while (offset < total) {
    const page = await fetchSeriesPage(seriesRef, offset, 512);
    bins.push(...page.bins);
    total = page.total;
    offset += page.bins.length;
    if (!page.bins.length) break;
  }
  return bins;
}

export function isStftFrames(bins: SeriesBin[]): bins is Array<[number, number[]]> {
  return bins.length > 0 && Array.isArray(bins[0]?.[1]);
}

export const COLORS = [
  "#1765cc", "#c65a19", "#2f8f5b", "#8b3d9a", "#b08900", "#0f7a8a", "#a33b5c", "#4a5568",
];
