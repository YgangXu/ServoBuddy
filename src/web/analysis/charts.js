/** Chart instances, overview strip, and drawing helpers. */

import {Waveform} from "/waveform.js";
import {state} from "./state.js";
import {$, number, text} from "./util.js";

function syncTime(index) {
  for (const chart of [waveform, compared]) {
    chart.cursor = index;
    chart.draw();
  }
  const relative = state.result && ["compare", "correlation", "transform"].includes(state.result.tool);
  const original = relative ? state.result.sources[0].first + index : index;
  if (state.inspection && original >= state.inspection.first && original < state.inspection.end) {
    loadRowsHook(original);
  }
}

function syncSeries(index) {
  for (const chart of [amplitude, psd]) {
    chart.cursor = index;
    chart.draw();
  }
  const bin = state.series[Math.max(0, Math.min(state.series.length - 1, Math.round(index)))];
  if (!bin) return;
  const columns = state.result?.metrics?.series_columns || [];
  text("cursor-readout", columns.map((name, i) =>
    `${name}=${Array.isArray(bin[i]) ? "…" : number(bin[i])}`).join(" · "));
}

/** Injected by workbench to avoid a circular import with sample loading. */
let loadRowsHook = () => {};
export function bindRowLoader(fn) {
  loadRowsHook = fn;
}

export const waveform = new Waveform($("analysis-waveform"), index => syncTime(index), index =>
  (index * state.primaryPeriod / 1e6).toFixed(2));
export const compared = new Waveform($("comparison-waveform"), index => syncTime(index), index =>
  (index * state.primaryPeriod / 1e6).toFixed(2));
export const amplitude = new Waveform($("amplitude-chart"), index => syncSeries(index), index =>
  state.axisLabel(index));
export const psd = new Waveform($("psd-chart"), index => syncSeries(index), index =>
  state.axisLabel(index));

/** Thin full-span strip used to pick the analysis range by dragging. */
export class OverviewStrip {
  constructor(canvas, onChange) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.onChange = onChange;
    this.frame = null;
    this.series = [];
    this.selection = null;
    this.drag = null;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener("pointerdown", event => this.begin(event));
    canvas.addEventListener("pointermove", event => this.move(event));
    canvas.addEventListener("pointerup", event => this.end(event));
    canvas.addEventListener("pointercancel", () => { this.drag = null; });
  }

  update(frame, series, selection) {
    this.frame = frame;
    this.series = series;
    this.selection = selection;
    this.draw();
  }

  setSelection(selection) {
    this.selection = selection;
    this.draw();
  }

  sampleAt(clientX) {
    if (!this.frame) return 0;
    const {left, width} = this.canvas.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - left) / Math.max(1, width)));
    const span = this.frame.last_sample_index - this.frame.first_sample_index;
    return Math.round(this.frame.first_sample_index + fraction * span);
  }

  begin(event) {
    if (!this.frame) return;
    this.canvas.setPointerCapture(event.pointerId);
    const sample = this.sampleAt(event.clientX);
    this.drag = {anchor: sample, current: sample};
    this.selection = {from: sample, to: sample};
    this.draw();
  }

  move(event) {
    if (!this.drag) return;
    this.drag.current = this.sampleAt(event.clientX);
    const from = Math.min(this.drag.anchor, this.drag.current);
    const to = Math.max(this.drag.anchor, this.drag.current);
    this.selection = {from, to};
    this.draw();
  }

  end(event) {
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
    const width = c.clientWidth, height = c.clientHeight;
    if (!width || !height) return;
    const scale = devicePixelRatio || 1;
    const pixelsX = Math.round(width * scale), pixelsY = Math.round(height * scale);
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
    const x = index => (index - first) / span * width;
    const visible = this.series.flatMap(series => series.points.filter(p => p.min !== null));
    let ymin = visible.length ? Math.min(...visible.map(p => p.min)) : -1;
    let ymax = visible.length ? Math.max(...visible.map(p => p.max)) : 1;
    const pad = Math.max((ymax - ymin) * .1, .01);
    ymin -= pad;
    ymax += pad;
    const y = value => height * (1 - (value - ymin) / (ymax - ymin));
    for (const series of this.series) {
      const points = series.points.filter(p => p.min !== null);
      if (!points.length) continue;
      g.fillStyle = series.color;
      g.globalAlpha = .35;
      g.beginPath();
      points.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max)));
      for (let i = points.length - 1; i >= 0; i--) {
        g.lineTo(x(points[i].sample_index), y(points[i].min));
      }
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = series.color;
      g.lineWidth = 1;
      g.beginPath();
      points.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max)));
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

export const overview = new OverviewStrip($("overview-strip"), (first, count) => {
  overviewChangeHook(first, count);
});

let overviewChangeHook = () => {};
export function bindOverviewChange(fn) {
  overviewChangeHook = fn;
}

export function showWaveform(chart, preview, source, color, relative) {
  const offset = relative ? source.first : 0;
  const frame = {
    ...preview.frame,
    first_sample_index: preview.frame.first_sample_index - offset,
    last_sample_index: preview.frame.last_sample_index - offset,
  };
  const lines = preview.channels.map(item => ({
    color,
    points: item.points.map(point => ({...point, sample_index: point.sample_index - offset})),
  }));
  if (chart === waveform) state.waveformOffset = offset;
  chart.highlight = null;
  chart.cursor = null;
  chart.fit();
  chart.update(frame, lines);
}

export function showSeries(chart, bins, column, color) {
  const width = Math.max(1, Math.ceil(bins.length / 512));
  const points = [];
  for (let offset = 0; offset < bins.length; offset += width) {
    const values = bins.slice(offset, offset + width).map(bin => bin[column]).filter(Number.isFinite);
    if (values.length) points.push({sample_index: offset, min: Math.min(...values), max: Math.max(...values)});
  }
  chart.cursor = null;
  chart.fit();
  chart.update({
    first_sample_index: 0,
    last_sample_index: Math.max(1, bins.length - 1),
    time_start_ns: 0,
    time_end_ns: 1,
    decimation: {source_samples: bins.length, display_points: points.length},
  }, [{points, color}]);
}

export function drawStft(frames, metrics) {
  const canvas = $("stft-canvas");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height || !frames.length) return;
  const scale = devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const bins = frames[0][1].length;
  const image = new ImageData(frames.length, bins);
  let peak = 0;
  for (const [, row] of frames) for (const value of row) peak = Math.max(peak, value);
  const floor = peak * 1e-4;
  for (let x = 0; x < frames.length; x++) {
    for (let y = 0; y < bins; y++) {
      const value = frames[x][1][y];
      const level = peak > 0 ? Math.max(0, Math.min(1, Math.log10(Math.max(value, floor) / floor) / 4)) : 0;
      const offset = ((bins - 1 - y) * frames.length + x) * 4;
      image.data[offset] = Math.round(255 * Math.min(1, level * 1.6));
      image.data[offset + 1] = Math.round(255 * Math.max(0, level * 1.4 - .4));
      image.data[offset + 2] = Math.round(255 * Math.max(0, .55 - level * .55 + (level > .85 ? level - .85 : 0) * 3));
      image.data[offset + 3] = 255;
    }
  }
  const buffer = document.createElement("canvas");
  buffer.width = frames.length;
  buffer.height = bins;
  buffer.getContext("2d").putImageData(image, 0, 0);
  const g = canvas.getContext("2d");
  g.imageSmoothingEnabled = false;
  g.drawImage(buffer, 0, 0, canvas.width, canvas.height);
  g.font = `${11 * scale}px system-ui, sans-serif`;
  g.fillStyle = "rgba(255,255,255,.92)";
  g.textBaseline = "top";
  g.fillText(`${number(metrics.rate_hz / 2)} Hz`, 6 * scale, 4 * scale);
  g.textBaseline = "bottom";
  g.fillText("0 Hz", 6 * scale, canvas.height - 4 * scale);
  g.textAlign = "right";
  g.fillText(`${number(frames[frames.length - 1][0])} s`, canvas.width - 6 * scale, canvas.height - 4 * scale);
  text("stft-note", `${metrics.frame_count} 帧 × ${metrics.bin_count} 频点 · Δf ${number(metrics.frequency_resolution_hz)} Hz · Δt ${number(metrics.time_resolution_s)} s · 0–${number(metrics.rate_hz / 2)} Hz`);
}

export function fitAll() {
  waveform.fit();
  compared.fit();
  amplitude.fit();
  psd.fit();
}

export function closeCharts() {
  [waveform, compared, amplitude, psd, overview].forEach(chart => chart.close());
}
