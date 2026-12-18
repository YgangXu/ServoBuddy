export class Waveform {
  constructor(canvas, onCursor, axisLabel = null) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.onCursor = onCursor;
    this.axisLabel = axisLabel;
    this.zoom = 1;
    this.offset = 0;
    this.cursor = null;
    this.highlight = null;
    this.series = [];
    this.viewMode = "fit";
    this.inspect = true;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    this.events = new AbortController();
    const listen = (name, handler, options = {}) => canvas.addEventListener(name, handler,
      {...options, signal: this.events.signal});
    listen("wheel", event => {
      event.preventDefault();
      if (!this.inspect) return;
      this.zoom = Math.min(64, Math.max(1, this.zoom * (event.deltaY < 0 ? 1.25 : .8)));
      this.offset = Math.min(this.offset, 1 - 1 / this.zoom);
      this.draw();
    }, {passive: false});
    const placeCursor = (clientX) => {
      if (!this.frame || typeof this.onCursor !== "function") return;
      const {left} = canvas.getBoundingClientRect();
      const fraction = (clientX - left - 52) / Math.max(1, canvas.clientWidth - 65);
      if (fraction < 0 || fraction > 1) return;
      const {first, last} = this.bounds();
      this.cursor = Math.round(first + fraction * (last - first));
      this.onCursor(this.cursor);
      this.draw();
    };
    listen("pointerdown", event => {
      if (!this.inspect) return;
      this.drag = {x: event.clientX, offset: this.offset};
      try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
    });
    listen("pointermove", event => {
      if (!this.drag) return;
      const delta = (event.clientX - this.drag.x) / canvas.clientWidth / this.zoom;
      this.offset = Math.min(1 - 1 / this.zoom, Math.max(0, this.drag.offset + delta));
      this.draw();
    });
    listen("pointercancel", () => { this.drag = null; });
    listen("pointerup", event => {
      if (this.drag && Math.abs(event.clientX - this.drag.x) < 5) placeCursor(event.clientX);
      this.drag = null;
      this.draw();
    });
    listen("click", event => {
      if (!this.inspect) return;
      placeCursor(event.clientX);
    });
    listen("dblclick", () => {
      if (!this.inspect) return;
      this.fit();
    });
  }

  setView(mode) {
    this.viewMode = mode;
    this.inspect = mode !== "follow";
    if (!this.inspect) {
      this.zoom = 1;
      this.offset = 0;
      this.cursor = null;
    }
    this.draw();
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
    c.dataset.view = this.viewMode;
    c.dataset.zoom = String(this.zoom);
    c.dataset.offset = String(this.offset);
    c.dataset.cursor = this.cursor == null ? "" : String(this.cursor);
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
    let ymin = visible.length ? Infinity : -1;
    let ymax = visible.length ? -Infinity : 1;
    for (const point of visible) {
      ymin = Math.min(ymin, point.min);
      ymax = Math.max(ymax, point.max);
    }
    const pad = Math.max((ymax - ymin) * .1, Math.abs(ymax) * 1e-6, 1e-12);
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
        g.fillText(this.axisLabel ? this.axisLabel(index) : Number(ms.toPrecision(6)) + " ms", px, top + h + 20);
      }
    }
    const step = (ymax - ymin) / 6;
    const decimals = Math.min(6, Math.max(1, Math.ceil(-Math.log10(step)) + 1));
    for (let i = 0; i <= 6; i++) {
      const py = top + i * h / 6;
      g.beginPath(); g.moveTo(left, py); g.lineTo(left + w, py); g.stroke();
      g.textAlign = "right";
      const value = ymax - i * step;
      g.fillText(step < 1e-5 || Math.abs(value) >= 1e6 ? value.toExponential(1) : value.toFixed(decimals), left - 8, py + 4);
    }
    g.save(); g.beginPath(); g.rect(left, top, w, h); g.clip();
    if (this.highlight && this.frame) {
      const from = x(this.highlight.from), to = x(this.highlight.to);
      g.fillStyle = "rgba(37,128,234,.08)";
      g.fillRect(from, top, to - from, h);
      g.strokeStyle = "rgba(37,128,234,.55)"; g.setLineDash([3, 3]); g.lineWidth = 1;
      g.beginPath(); g.moveTo(from, top); g.lineTo(from, top + h); g.moveTo(to, top); g.lineTo(to, top + h); g.stroke();
      g.setLineDash([]);
    }
    const decimation = this.frame?.decimation || {};
    const bucket = Math.max(1, Math.ceil((decimation.source_samples || 128) / (decimation.display_points || 128)));
    for (const series of this.series) {
      const runs = [];
      let run = [];
      for (const point of series.points) {
        const previous = run[run.length - 1];
        if (point.min === null || (previous && point.sample_index - previous.sample_index > bucket)) {
          if (run.length) runs.push(run);
          run = point.min === null ? [] : [point];
        } else {
          run.push(point);
        }
      }
      if (run.length) runs.push(run);
      // Min/max envelope: a filled band reads correctly for both slow and fast content.
      g.fillStyle = series.color; g.strokeStyle = series.color; g.lineWidth = 1.2;
      for (const part of runs) {
        if (part.length === 1) {
          const px = x(part[0].sample_index);
          g.beginPath(); g.moveTo(px, y(part[0].min)); g.lineTo(px, y(part[0].max) - .6); g.stroke();
          continue;
        }
        g.beginPath();
        part.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max)));
        for (let i = part.length - 1; i >= 0; i--) g.lineTo(x(part[i].sample_index), y(part[i].min));
        g.closePath();
        g.globalAlpha = .3; g.fill(); g.globalAlpha = 1;
        g.beginPath();
        part.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.max)));
        g.stroke();
        g.beginPath();
        part.forEach((point, i) => (i ? g.lineTo : g.moveTo).call(g, x(point.sample_index), y(point.min)));
        g.stroke();
      }
    }
    if (this.cursor !== null) {
      g.strokeStyle = "#4e6175"; g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(x(this.cursor), top); g.lineTo(x(this.cursor), top + h); g.stroke();
    }
    g.restore();
  }

  close() { this.events.abort(); this.observer.disconnect(); }
}
