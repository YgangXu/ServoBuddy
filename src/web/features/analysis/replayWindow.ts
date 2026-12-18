/** Bounded Dataset replay window. Seeking moves the cursor and does not rewrite samples. */

export const REPLAY_CAP = 65536;

export interface ReplayWindow {
  start: number;
  count: number;
  cursor: number;
}

export function replayWindow(
  first: number,
  end: number,
  cursor: number,
  cap = REPLAY_CAP,
): ReplayWindow {
  const length = Math.max(0, end - first);
  if (length === 0) return {start: first, count: 0, cursor: first};
  const last = end - 1;
  const placed = Math.min(last, Math.max(first, Math.round(cursor)));
  if (length <= cap) return {start: first, count: length, cursor: placed};
  const start = Math.min(placed, end - cap);
  return {start, count: Math.min(cap, end - start), cursor: placed};
}
