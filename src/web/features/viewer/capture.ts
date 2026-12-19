import type {DisplayFrame} from "@/services/api/samples";

export interface Trigger {
  id: string;
  edge: "rising" | "falling";
  level: number;
  after: number;
  post: number;
  hit?: number;
}

export interface Capture {
  frame: DisplayFrame;
  data: ReadonlyMap<string, number[]>;
  hit: number | null;
}

// The first sample after arming may use its predecessor in the same window.
// Never infer an edge across a missing or rejected sample.
export function crossing(values: readonly number[], first: number, trigger: Trigger) {
  for (let i = Math.max(1, trigger.after - first + 1); i < values.length; i++) {
    const a = values[i - 1], b = values[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (trigger.edge === "rising" ? a < trigger.level && b >= trigger.level
      : a > trigger.level && b <= trigger.level) return first + i;
  }
  return null;
}

export function windowOf(snapshot: Capture, offset: number, length: number): Capture {
  const {frame, data, hit} = snapshot;
  const total = frame.last_sample_index - frame.first_sample_index + 1;
  const count = Math.max(1, Math.min(total, length));
  const start = Math.max(0, Math.min(total - count, offset));
  const period = (frame.time_end_ns - frame.time_start_ns) / Math.max(1, total - 1);
  const first = frame.first_sample_index + start;
  const times = frame.sample_times_ns?.slice(start, start + count);
  const stamps = times?.filter((stamp): stamp is number => stamp != null) ?? [];
  return {
    hit,
    data: new Map(Array.from(data, ([id, values]) => [id, values.slice(start, start + count)])),
    frame: {
      ...frame, first_sample_index:first, last_sample_index:first + count - 1,
      time_start_ns: stamps.length ? stamps[0] : frame.time_start_ns + period * start,
      time_end_ns: stamps.length ? stamps[stamps.length - 1] : frame.time_start_ns + period * (start + count - 1),
      sample_times_ns: times,
      decimation:{method:"raw", source_samples:count, display_points:count},
    },
  };
}
