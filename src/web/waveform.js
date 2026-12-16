export class Waveform {
  constructor(canvas, onCursor, axisLabel = null) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.onCursor = onCursor;
    this.axisLabel = axisLabel;
    this.zoom = 1;
    this.offset = 0;
    this.cursor = null;
    this.series = [];
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener("wheel", event => {
      event.preventDefault();
      this.zoom = Math.min(64, Math.max(1, this.zoom * (event.deltaY < 0 ? 1.25 : .8)));
      this.offset = Math.min(this.offset, 1 - 1 / this.zoom);
      this.draw();
    }, {passive: false});
    canvas.addEventListener("pointerdown", event => {
      this.drag = {x: event.clientX, offset: this.offset};
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", event => {
      if (!this.drag) return;
      const delta = (event.clientX - this.drag.x) / canvas.clientWidth / this.zoom;
      this.offset = Math.min(1 - 1 / this.zoom, Math.max(0, this.drag.offset + delta));
      this.draw();
    });
    canvas.addEventListener("pointercancel", () => { this.drag = null; });
    canvas.addEventListener("pointerup", event => {
      if (this.drag && Math.abs(event.clientX - this.drag.x) < 5 && this.frame) {
        const {left} = canvas.getBoundingClientRect();
        const fraction = (event.clientX - left - 52) / Math.max(1, canvas.clientWidth - 65);
        if (fraction >= 0 && fraction <= 1) {
          const {first, last} = this.bounds();
          this.cursor = Math.round(first + fraction * (last - first));
          this.onCursor(this.cursor);
        }
      }
      this.drag = null;
      this.draw();
    });
  }

  fit() { this.zoom = 1; this.offset = 0; this.draw(); }

  update(frame, series) { this.frame = frame; this.series = series; this.draw(); }

  bounds() {
    const span = Math.max(1, this.frame.last_sample_index - this.frame.first_sample_index);
    const last = this.frame.last_sample_index - span * this.offset;
    return {first: last - span / this.zoom, last};
  }

  draw() {
    const {canvas: c, context: g} = this;
    const width = c.clientWidth, height = c.clientHeight;
    if (!width || !height) return;
    const scale = devicePixelRatio || 1;
    const pixelsX = Math.round(width * scale), pixelsY = Math.round(height * scale);
    if (c.width !== pixelsX || c.height !== pixelsY) { c.width = pixelsX; c.height = pixelsY; }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, height);
    const left = 52, top = 19, w = width - 65, h = height - 50;
    if (w <= 0 || h <= 0) return;
    const {first, last} = this.frame ? this.bounds() : {first: 0, last: 1};
    const x = index => left + (index - first) / (last - first) * w;
    const visible = this.series.flatMap(series => series.points.filter(
      p => p.sample_index >= first && p.sample_index <= last && p.min !== null));
    let ymin = visible.length ? Math.min(...visible.map(p => p.min)) : -1;
    let ymax = visible.length ? Math.max(...visible.map(p => p.max)) : 1;
    const pad = Math.max((ymax - ymin) * .1, .01);
    ymin -= pad; ymax += pad;
    const y = value => top + (ymax - value) / (ymax - ymin) * h;
    g.strokeStyle = "#e4ebf3"; g.fillStyle = "#52667a";
    g.font = "11px system-ui";
    for (let i = 0; i <= 8; i++) {
      const px = left + i * w / 8;
      g.beginPath(); g.moveTo(px, top); g.lineTo(px, top + h); g.stroke();
      if (this.frame && i % 2 === 0) {
        const index = first + i * (last - first) / 8;
        const rate = (this.frame.time_end_ns - this.frame.time_start_ns) /
          Math.max(1, this.frame.last_sample_index - this.frame.first_sample_index);
        const ms = (this.frame.time_start_ns + (index - this.frame.first_sample_index) * rate) / 1e6;
        g.textAlign = i === 8 ? "right" : "center";
        g.fillText(this.axisLabel ? this.axisLabel(index) : ms.toFixed(1), px, top + h + 20);
      }
    }
    for (let i = 0; i <= 6; i++) {
      const py = top + i * h / 6;
      g.beginPath(); g.moveTo(left, py); g.lineTo(left + w, py); g.stroke();
      g.textAlign = "right";
      g.fillText((ymax - i * (ymax - ymin) / 6).toFixed(1), left - 8, py + 4);
    }
    g.save(); g.beginPath(); g.rect(left, top, w, h); g.clip();
    for (const series of this.series) {
      g.lineWidth = 1.5;
      g.strokeStyle = series.color;
      g.beginPath();
      let previous = null;
      const expected = Math.ceil(this.frame.decimation.source_samples / 128);
      for (const point of series.points) {
        if (point.min === null) { previous = null; continue; }
        const px = x(point.sample_index);
        const mid = y((point.min + point.max) / 2);
        if (previous && point.sample_index - previous.sample_index <= expected) {
          g.moveTo(x(previous.sample_index), y((previous.min + previous.max) / 2));
          g.lineTo(px, mid);
        }
        g.moveTo(px, y(point.min)); g.lineTo(px, y(point.max) - .6);
        previous = point;
      }
      g.stroke();
    }
    if (this.cursor !== null) {
      g.strokeStyle = "#4e6175"; g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(x(this.cursor), top); g.lineTo(x(this.cursor), top + h); g.stroke();
    }
    g.restore();
  }

  close() { this.observer.disconnect(); }
}
