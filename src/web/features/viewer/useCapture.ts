import {useEffect, useMemo, useState} from "react";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import {useColumns} from "@/features/monitor/useColumns";
import {crossing, windowOf, type Trigger, type Capture} from "./capture";

const emptyColumns: ReadonlyMap<string, number[]> = new Map();

export function useCapture(monitor: Pick<LiveMonitor, "variables" | "frame" | "status">, ids: string[]) {
  const [pending, setPending] = useState<Trigger | "freeze" | null>(null);
  const [snapshot, setSnapshot] = useState<Capture | null>(null);
  const [offset, setOffset] = useState(0);
  const [length, setLength] = useState(2048);
  const running = monitor.status?.stream === "streaming";
  const channels = snapshot ? [] : pending ? monitor.variables.map(v => v.id) : ids;
  const live = useColumns(monitor.frame, channels, running);
  const reset = () => { setSnapshot(null); setPending(null); };
  useEffect(() => {
    if (!running) setPending(null);
  }, [running]);
  useEffect(() => {
    const frame = live.sourceFrame;
    if (!running || !pending || !frame || live.error || !live.data.size) return;
    if (monitor.variables.some(v => !live.data.has(v.id))) return;
    const hit = pending === "freeze" ? null :
      pending.hit ?? crossing(live.data.get(pending.id) || [], frame.first_sample_index, pending);
    if (pending !== "freeze" && hit == null) return;
    if (pending !== "freeze" && hit != null) {
      if (hit < frame.first_sample_index) {
        setPending({...pending, after:frame.first_sample_index - 1, hit:undefined});
        return;
      }
      if (frame.last_sample_index - hit < pending.post) {
        if (pending.hit == null) setPending({...pending, hit});
        return;
      }
    }
    setSnapshot({frame, data:live.data, hit});
    setPending(null);
    setOffset(0);
    setLength(frame.last_sample_index - frame.first_sample_index + 1);
  }, [pending, running, live.sourceFrame, live.data, live.error, monitor.variables]);
  const view = useMemo(() => snapshot && windowOf(snapshot, offset, length), [snapshot, offset, length]);
  const total = snapshot ? snapshot.frame.last_sample_index - snapshot.frame.first_sample_index + 1 : 0;
  const resize = (count: number) => {
    const center = snapshot?.hit != null ? snapshot.hit - snapshot.frame.first_sample_index : offset + length / 2;
    setOffset(Math.max(0, Math.min(total - count, Math.round(center - count / 2))));
    setLength(count);
  };
  return {pending, arm:setPending, reset, view, total, offset, setOffset, length, resize,
    columns:view ? {data:view.data, error:""} :
      !running && live.sourceFrame !== monitor.frame
        ? {data:emptyColumns, error:live.error}
        : live};
}
export type CaptureState = ReturnType<typeof useCapture>;
