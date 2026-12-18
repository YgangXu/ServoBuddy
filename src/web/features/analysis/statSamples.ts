/** Raw samples for interval statistics. Envelopes are display-only and are not the statistic. */

import type {DisplayFrame} from "@/services/api/samples";
import {fetchSamplesBinary} from "@/services/api/samples";
import {readSampleValues, type TimedSample} from "./intervalStats";

export function timeBaseFromFrame(frame: DisplayFrame): {t0_ns: number; period_ns: number} {
  const span = Math.max(1, frame.last_sample_index - frame.first_sample_index);
  const period = (frame.time_end_ns - frame.time_start_ns) / span;
  return {
    t0_ns: frame.time_start_ns - frame.first_sample_index * period,
    period_ns: period,
  };
}

export function loadDatasetStatSamples(
  datasetId: string,
  channelId: string,
  first: number,
  count: number,
  token: string,
  timeBase: {t0_ns: number; period_ns: number},
  accepted: readonly number[],
): Promise<TimedSample[]> {
  return readSampleValues(
    (start, pageCount) => fetchSamplesBinary(datasetId, channelId, start, pageCount, token),
    first,
    count,
    timeBase,
    accepted,
  );
}

export function loadLiveStatSamples(
  channelId: string,
  first: number,
  count: number,
  timeBase: {t0_ns: number; period_ns: number},
  accepted: readonly number[],
  token: string,
): Promise<TimedSample[]> {
  return readSampleValues(async (start, pageCount) => {
    const response = await fetch(
      `/api/v1/monitor/samples?from_sample_index=${start}`
      + `&sample_count=${pageCount}`
      + `&channel_ids=${encodeURIComponent(channelId)}`,
      {headers: token ? {Authorization: `Bearer ${token}`} : {}},
    );
    if (!response.ok) {
      const problem = await response.json().catch(() => ({} as {error?: {message?: string}}));
      throw new Error(problem.error?.message || `读取样本失败 (${response.status})`);
    }
    return response.arrayBuffer();
  }, first, count, timeBase, accepted);
}
