/** React lifecycle adapter around the existing Canvas Waveform renderer. */

import {forwardRef, useEffect, useImperativeHandle, useRef} from "react";
import {Waveform} from "../../waveform.js";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";

export interface WaveformHostHandle {
  fit: () => void;
  bounds: () => {first: number; last: number} | null;
  setMarker: (which: "x0" | "x1", enabled: boolean) => void;
  setStats: (enabled: boolean) => void;
}

interface Props {
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  highlight?: {from: number; to: number} | null;
  onCursor?: (sampleIndex: number) => void;
  axisLabel?: (sampleIndex: number) => string;
  axisUnit?: "s";
  sampleMarkers?: boolean;
  /** follow locks the latest window. inspect keeps zoom and pan. */
  view?: "fit" | "follow" | "inspect";
  /** Stopped MCUViewer curve: x0 and x1 drag lines instead of a click cursor. */
  markers?: boolean;
  onMarkers?: (markers: {x0: number | null; x1: number | null}) => void;
  /** Stopped or replayed plot: full-height interval rectangle. */
  stats?: boolean;
  onStatsRange?: (range: {x0: number; x1: number} | null) => void;
  /** Dataset replay position. Null on a live stream. */
  playhead?: number | null;
  className?: string;
  "aria-label"?: string;
}

export const WaveformHost = forwardRef<WaveformHostHandle, Props>(function WaveformHost({
  frame,
  series,
  highlight = null,
  onCursor,
  axisLabel,
  axisUnit,
  sampleMarkers = false,
  view = "fit",
  markers = false,
  onMarkers,
  stats = false,
  onStatsRange,
  playhead = null,
  className,
  "aria-label": ariaLabel,
}, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Waveform | null>(null);
  const cursorRef = useRef(onCursor);
  const markersRef = useRef(onMarkers);
  const statsRef = useRef(onStatsRange);
  cursorRef.current = onCursor;
  markersRef.current = onMarkers;
  statsRef.current = onStatsRange;

  useImperativeHandle(ref, () => ({
    fit: () => {
      chartRef.current?.fit();
    },
    setMarker: (which, enabled) => {
      chartRef.current?.setMarker(which, enabled);
    },
    setStats: enabled => {
      chartRef.current?.setStats(enabled);
    },
    bounds: () => {
      const chart = chartRef.current as {bounds?: () => {first: number; last: number}; frame?: unknown} | null;
      if (!chart?.frame || typeof chart.bounds !== "function") return null;
      return chart.bounds();
    },
  }), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const chart = new Waveform(
      canvas,
      (index: number) => cursorRef.current?.(index),
      axisLabel || null,
      axisUnit || null,
      sampleMarkers,
    );
    chart.onMarkers = markers => markersRef.current?.(markers);
    chart.onStatsRange = range => statsRef.current?.(range);
    chartRef.current = chart;
    return () => {
      chart.close();
      chartRef.current = null;
    };
  }, [axisLabel, axisUnit, sampleMarkers]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (!frame) {
      chart.setView("follow");
      chart.update(null, []);
      return;
    }
    chart.highlight = highlight;
    chart.markerControls = markers;
    chart.playhead = playhead;
    chart.setView(view);
    if (view !== "inspect") chart.cursor = null;
    chart.update(frame, series);
    chart.setStats(stats && view === "inspect");
    // Follow and result updates fit the window. Inspect keeps the user's zoom.
    if (view !== "inspect") chart.fit();
  }, [frame, series, highlight, axisLabel, axisUnit, sampleMarkers, view, markers, playhead, stats]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-label={ariaLabel || "波形"}
      tabIndex={0}
      style={{width: "100%", height: "100%", display: "block"}}
    />
  );
});
