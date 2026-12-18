/** Skip missed deadlines. A slow read must never enqueue catch-up polls. */
export function refreshDelay(start: number, now: number, interval: number) {
  const elapsed = Math.max(0, now - start);
  return interval - elapsed % interval;
}

interface Identity {stream_id: string; frame_id?: number}

export function sameFrame(previous: Identity | undefined, next: Identity) {
  return next.frame_id != null && previous?.stream_id === next.stream_id && previous.frame_id === next.frame_id;
}
