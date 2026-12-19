import {useEffect, useState} from "react";
import type {Mode} from "./plotData";

export function indexSeconds(frame: {first_sample_index: number; last_sample_index: number; time_start_ns: number; time_end_ns: number; sample_times_ns?: Array<number | null>}, index: number): number {
  const stamp = frame.sample_times_ns?.[index - frame.first_sample_index];
  if (stamp != null) return stamp / 1e9;
  const span = Math.max(1, frame.last_sample_index - frame.first_sample_index);
  const rate = (frame.time_end_ns - frame.time_start_ns) / span;
  return (frame.time_start_ns + (index - frame.first_sample_index) * rate) / 1e9;
}

export function useMeasurement(plotName: string, mode: Mode, streaming: boolean, channelIds: readonly string[]) {
  const [statSeries, setStatSeries] = useState("");
  const [selectRange, setSelectRange] = useState(false);
  const [statEdges, setStatEdges] = useState<{x0: number; x1: number} | null>(null);
  const valid = channelIds.includes(statSeries);
  useEffect(() => {
    setStatSeries("");
    setSelectRange(false);
    setStatEdges(null);
  }, [plotName, mode, streaming]);
  useEffect(() => {
    if (!valid) {
      setStatSeries("");
      setSelectRange(false);
      setStatEdges(null);
    }
  }, [valid]);
  return {statSeries: valid ? statSeries : "", setStatSeries, selectRange, setSelectRange, statEdges, setStatEdges};
}
export type Measurement = ReturnType<typeof useMeasurement>;
