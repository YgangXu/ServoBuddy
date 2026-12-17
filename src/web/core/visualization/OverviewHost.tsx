/** Overview range strip adapter (drag to select analysis window). */

import {useEffect, useRef} from "react";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";

interface Props {
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  selection: {from: number; to: number} | null;
  onChange: (first: number, count: number) => void;
}

class OverviewStrip {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  onChange: (first: number, count: number) => void;
  frame: DisplayFrame | null = null;
  series: WaveformSeries[] = [];
  selection: {from: number; to: number} | null = null;
  drag: {anchor: number; current: number} | null = null;
  observer: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, onChange: (first: number, count: number) => void) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2d context unavailable");
    this.canvas = canvas;
    this.context = context;
    this.onChange = onChange;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener("pointerdown", event => this.begin(event));
    canvas.addEventListener("pointermove", event => this.move(event));
    canvas.addEventListener("pointerup", event => this.end(event));
    canvas.addEventListener("pointercancel", () => { this.drag = null; });
  }

  update(frame: DisplayFrame | null, series: WaveformSeries[], selection: {from: number; to: number} | null) {
    this.frame = frame;
    this.series = series;
    this.selection = selection;
    this.draw();
  }

  sampleAt(clientX: number) {
    if (!this.frame) return 0;
    const {left, width} = this.canvas.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - left) / Math.max(1, width)));
    const span = this.frame.last_sample_index - this.frame.first_sample_index;
    return Math.round(this.frame.first_sample_index + fraction * span);
  }

  begin(event: PointerEvent) {
    if (!this.frame) return;
    this.canvas.setPointerCapture(event.pointerId);
    const sample = this.sampleAt(event.clientX);
    this.drag = {anchor: sample, current: sample};
    this.selection = {from: sample, to: sample};
    this.draw();
  }

  move(event: PointerEvent) {
    if (!this.drag) return;
    this.drag.current = this.sampleAt(event.clientX);
    this.selection = {
      from: Math.min(this.drag.anchor, this.drag.current),
      to: Math.max(this.drag.anchor, this.drag.current),
    };
    this.draw();
  }

  end(event: PointerEvent) {
    if (!this.drag || !this.frame) return;
    this.drag.current = this.sampleAt(event.clientX);
    const from = Math.min(this.drag.anchor, this.drag.current);
    const to = Math.max(this.drag.anchor, this.drag.current);
    this.drag = null;
    const first = from;
    const count = Math.max(1, to - from + 1);
    this.selection = {from: first, to: first + count - 1};
    this.draw();
    this.onChange(first, count);
  }

  draw() {
    const {canvas: c, context: g} = this;
    const width = c.clientWidth;
    const height = c.clientHeight;
    if (!width || !height) return;
    const scale = devicePixelRatio || 1;
    const pixelsX = Math.round(width * scale);
    const pixelsY = Math.round(height * scale);
    if (c.width !== pixelsX || c.height !== pixelsY) {
      c.width = pixelsX;
      c.height = pixelsY;
    }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, height);
    g.fillStyle = "#f4f7fb";
    g.fillRect(0, 0, width, height);
    if (!this.frame || !this.series.length) return;
    const first = this.frame.first_sample_index;
    const last = this.frame.last_sample_index;
    const span = Math.max(1, last - first);
    const x = (index: number) => (index - first) / span * width;
    const visible = this.series.flatMap(series => series.points.filter(point => point.min !== null));
    let ymin = visible.length ? Math.min(...visible.map(point => point.min as number)) : -1;
    let ymax = visible.length ? Math.max(...visible.map(point => point.max as number)) : 1;
    const pad = Math.max((ymax - ymin) * 0.1, 0.01);
    ymin -= pad;
    ymax += pad;
    const y = (value: number) => height * (1 - (value - ymin) / (ymax - ymin));
    for (const series of this.series) {
      const points = series.points.filter(point => point.min !== null);
      if (!points.length) continue;
      g.fillStyle = series.color;
      g.globalAlpha = 0.35;
      g.beginPath();
      points.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max as number)));
      for (let i = points.length - 1; i >= 0; i--) {
        g.lineTo(x(points[i].sample_index), y(points[i].min as number));
      }
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = series.color;
      g.lineWidth = 1;
      g.beginPath();
      points.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max as number)));
      g.stroke();
    }
    if (this.selection) {
      const from = x(this.selection.from);
      const to = x(this.selection.to);
      g.fillStyle = "rgba(37,128,234,.18)";
      g.fillRect(from, 0, Math.max(2, to - from), height);
      g.strokeStyle = "rgba(37,128,234,.7)";
      g.setLineDash([3, 2]);
      g.beginPath();
      g.moveTo(from, 0);
      g.lineTo(from, height);
      g.moveTo(to, 0);
      g.lineTo(to, height);
      g.stroke();
      g.setLineDash([]);
    }
  }

  close() {
    this.observer.disconnect();
  }
}

export function OverviewHost({frame, series, selection, onChange}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stripRef = useRef<OverviewStrip | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const strip = new OverviewStrip(canvas, (first, count) => onChangeRef.current(first, count));
    stripRef.current = strip;
    return () => {
      strip.close();
      stripRef.current = null;
    };
  }, []);

  useEffect(() => {
    stripRef.current?.update(frame, series, selection);
  }, [frame, series, selection]);

  return (
    <canvas
      ref={canvasRef}
      height={36}
      aria-label="分析范围总览条，拖动选择范围"
      style={{width: "100%", height: 36, display: "block"}}
    />
  );
}
