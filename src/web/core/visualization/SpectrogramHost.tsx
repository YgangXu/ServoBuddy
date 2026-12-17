/** Canvas spectrogram renderer for STFT AnalysisResult frames. */

import {useEffect, useRef} from "react";

export type StftFrame = [number, number[]];

export interface StftMetrics {
  rate_hz?: number;
  frame_count?: number;
  bin_count?: number;
  frequency_resolution_hz?: number;
  time_resolution_s?: number;
}

interface Props {
  frames: StftFrame[];
  metrics: StftMetrics;
  className?: string;
  "aria-label"?: string;
}

function formatNumber(value: number | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 100 || Number.isInteger(value)) return String(Math.round(value * 1000) / 1000);
  return value.toPrecision(4);
}

export function spectrogramNote(frames: StftFrame[], metrics: StftMetrics): string {
  const rate = Number(metrics.rate_hz) || 0;
  return [
    `${metrics.frame_count ?? frames.length} 帧 × ${metrics.bin_count ?? frames[0]?.[1]?.length ?? 0} 频点`,
    `Δf ${formatNumber(Number(metrics.frequency_resolution_hz))} Hz`,
    `Δt ${formatNumber(Number(metrics.time_resolution_s))} s`,
    frames.length ? `帧中心 ${formatNumber(frames[0][0])}–${formatNumber(frames[frames.length-1][0])} s` : null,
    rate ? `0–${formatNumber(rate / 2)} Hz` : null,
  ].filter(Boolean).join(" · ");
}

function paint(canvas: HTMLCanvasElement, frames: StftFrame[], metrics: StftMetrics): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height || !frames.length) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const bins = frames[0][1].length;
  const image = new ImageData(frames.length, bins);
  let peak = 0;
  for (const [, row] of frames) {
    for (const value of row) peak = Math.max(peak, value);
  }
  const floor = peak * 1e-4;
  for (let x = 0; x < frames.length; x++) {
    for (let y = 0; y < bins; y++) {
      const value = frames[x][1][y];
      const level = peak > 0
        ? Math.max(0, Math.min(1, Math.log10(Math.max(value, floor) / floor) / 4))
        : 0;
      const offset = ((bins - 1 - y) * frames.length + x) * 4;
      image.data[offset] = Math.round(255 * Math.min(1, level * 1.6));
      image.data[offset + 1] = Math.round(255 * Math.max(0, level * 1.4 - 0.4));
      image.data[offset + 2] = Math.round(255 * Math.max(
        0,
        0.55 - level * 0.55 + (level > 0.85 ? level - 0.85 : 0) * 3,
      ));
      image.data[offset + 3] = 255;
    }
  }
  const buffer = document.createElement("canvas");
  buffer.width = frames.length;
  buffer.height = bins;
  buffer.getContext("2d")!.putImageData(image, 0, 0);
  const g = canvas.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(buffer, 0, 0, canvas.width, canvas.height);
  g.font = `${11 * scale}px system-ui, sans-serif`;
  g.fillStyle = "rgba(255,255,255,.92)";
  g.textBaseline = "top";
  const rate = Number(metrics.rate_hz) || 0;
  g.fillText(`${formatNumber(rate / 2)} Hz`, 6 * scale, 4 * scale);
  g.textBaseline = "bottom";
  g.fillText("0 Hz", 6 * scale, canvas.height - 4 * scale);
  g.textAlign = "right";
  g.fillText(
    `${formatNumber(frames[frames.length - 1][0])} s`,
    canvas.width - 6 * scale,
    canvas.height - 4 * scale,
  );
}

export function SpectrogramHost({
  frames,
  metrics,
  className,
  "aria-label": ariaLabel,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const redraw = () => paint(canvas, frames, metrics);
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [frames, metrics]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-label={ariaLabel || "时频图"}
      style={{width: "100%", height: "100%", display: "block"}}
    />
  );
}
