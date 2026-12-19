import {useEffect, useRef, useState} from "react";
import type {DisplayFrame} from "@/services/api/samples";
import {decodeColumns} from "./decodeColumns";
import {readWindow} from "./sampleWindow";

export interface Columns {data: ReadonlyMap<string, number[]>; error: string}

// All value plots share one interleaved window. Keep one request in flight
// and skip superseded live frames instead of queuing work on the sampler.
export function useColumns(frame: DisplayFrame | null, ids: string[], live: boolean) {
  const key = JSON.stringify([...new Set(ids)].sort());
  const latest = useRef(frame);
  latest.current = frame;
  const stoppedFrame = live ? null : frame;
  const [data, setData] = useState(new Map<string, number[]>());
  const [sourceFrame, setSourceFrame] = useState<DisplayFrame | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const channels: string[] = JSON.parse(key);
    setSourceFrame(null);
    setData(new Map());
    setError("");
    if (!channels.length) return;
    const controller = new AbortController();
    let timer = 0;
    let previous: DisplayFrame | null = null;
    async function read() {
      const current = latest.current;
      try {
        if (!current || previous === current) return;
        const first = current.first_sample_index;
        const count = current.last_sample_index - first + 1;
        const bytes = await readWindow(first, count, channels, controller.signal);
        const columns = decodeColumns(bytes, channels, count);
        if (!controller.signal.aborted) {
          previous = current;
          setSourceFrame(current);
          setData(columns);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(String(e));
      } finally {
        if (live && !controller.signal.aborted) timer = window.setTimeout(read, 125);
      }
    }
    void read();
    return () => {controller.abort(); window.clearTimeout(timer);};
  }, [key, live, stoppedFrame]);
  return {data, error, sourceFrame};
}
