/** React lifecycle adapter around the existing Canvas Waveform renderer. */

import {forwardRef, useEffect, useImperativeHandle, useRef} from "react";
import {Waveform} from "../../waveform.js";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";

export interface WaveformHostHandle {
  fit: () => void;
  bounds: () => {first: number; last: number} | null;
}

interface Props {
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  highlight?: {from: number; to: number} | null;
  onCursor?: (sampleIndex: number) => void;
  axisLabel?: (sampleIndex: number) => string;
  className?: string;
  "aria-label"?: string;
}

export const WaveformHost = forwardRef<WaveformHostHandle, Props>(function WaveformHost({
  frame,
  series,
  highlight = null,
  onCursor,
  axisLabel,
  className,
  "aria-label": ariaLabel,
}, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Waveform | null>(null);
  const cursorRef = useRef(onCursor);
  cursorRef.current = onCursor;

  useImperativeHandle(ref, () => ({
    fit: () => {
      chartRef.current?.fit();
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
    );
    chartRef.current = chart;
    return () => {
      chart.close();
      chartRef.current = null;
    };
  }, [axisLabel]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !frame) return;
    chart.highlight = highlight;
    chart.cursor = null;
    // Fit after the new series land so Y autoscale matches the visible units/channels.
    chart.update(frame, series);
    chart.fit();
  }, [frame, series, highlight, axisLabel]);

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
