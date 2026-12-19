import {projectFrame, drawTraces} from "./waveformProjection.js";

// Per-curve inspection state. Never publish amplitude ranges to time-linked plots.
class AmplitudeAxis {
  reset() {
    this.override = null;
    this.drag = null;
  }

  resolve(min, max, config) {
    if (this.config !== config) this.reset();
    this.config = config;
    this.base = {min, max};
    return this.override ?? this.base;
  }

  set(min, max) {
    if (max > min && Number.isFinite(max - min)) this.override = {min, max};
  }

  wheel(fraction, delta) {
    if (!this.base || !delta) return;
    const {min, max} = this.override ?? this.base;
    const baseSpan = this.base.max - this.base.min;
    const span = Math.max(baseSpan / 64, Math.min(baseSpan * 64,
      (max - min) * (delta < 0 ? .8 : 1.25)));
    const anchor = max - fraction * (max - min);
    this.set(anchor - (1 - fraction) * span, anchor + fraction * span);
  }

  start(event) {
    const range = this.override ?? this.base;
    if (range) this.drag = {...range, id: event.pointerId, y: event.clientY};
  }

  move(event, height) {
    const {id, y, min, max} = this.drag;
    if (event.pointerId !== id || height <= 0) return;
    const shift = (event.clientY - y) * (max - min) / height;
    this.set(min + shift, max + shift);
  }
}

export class Waveform {
  constructor(canvas, onCursor, axisLabel = null, axisUnit = null, sampleMarkers = false) {
    this.canvas = canvas;
    this.amplitude = new AmplitudeAxis();
    this.context = canvas.getContext("2d");
    this.onCursor = onCursor;
    this.axisLabel = axisLabel;
    this.axisUnit = axisUnit;
    this.sampleMarkers = sampleMarkers;
    this.zoom = 1;
    this.offset = 0;
    this.cursor = null;
    this.markerX0 = null;
    this.markerX1 = null;
    this.statsX0 = null;
    this.statsX1 = null;
    this.playhead = null;
    this.markerControls = false;
    this.highlight = null;
    this.series = [];
    this.viewMode = "fit";
    this.inspect = true;
    this.pendingDraw = null;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    this.events = new AbortController();
    const listen = (name, handler, options = {}) => canvas.addEventListener(name, handler,
      {...options, signal: this.events.signal});
    listen("waveform-apply", event => {
      if (!this.inspect || !this.frame) return;
      const {zoom, offset, x0, x1} = event.detail;
      this.zoom=zoom;
      this.offset=offset;
      this.markerX0=x0;
      this.markerX1=x1;
      this.draw();
    });
    const axisAt = event => {
      if (!canvas.parentElement?.dataset?.timeZoom) return null;
      const {left, top} = canvas.getBoundingClientRect();
      const x = event.clientX - left, y = event.clientY - top;
      if (x < 52 && y >= 19 && y <= canvas.clientHeight - 31) return "y";
      if (y > canvas.clientHeight - 31 && x >= 52) return "x";
      return null;
    };
    listen("wheel", event => {
      event.preventDefault();
      if (!this.inspect || this.zoomBox || this.amplitude.drag) return;
      if (axisAt(event) === "y") {
        if (!this.frame) return;
        const y = event.clientY - canvas.getBoundingClientRect().top - 19;
        this.amplitude.wheel(y / Math.max(1, canvas.clientHeight - 50), event.deltaY);
        this.draw();
        return;
      }
      const anchor = 1 - Math.min(1, Math.max(0, this.plotFraction(event.clientX)));
      const previousSpan = 1 / this.zoom;
      this.zoom = Math.min(64, Math.max(1, this.zoom * (event.deltaY < 0 ? 1.25 : .8)));
      this.offset = Math.max(0, Math.min(this.offset + anchor * (previousSpan - 1 / this.zoom), 1 - 1 / this.zoom));
      this.draw(); this.publish();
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
    const cancelZoom = () => {
      if (!this.zoomBox) return;
      this.zoomBox = null;
      this.draw();
    };
    listen("keydown", event => { if (event.key === "Escape") cancelZoom(); });
    listen("lostpointercapture", cancelZoom);
    listen("pointerdown", event => {
      if (!this.inspect) return;
      if (this.zoomBox || this.amplitude.drag) return;
      const axis = axisAt(event);
      if (axis) {
        if (!this.frame || event.button !== 0) return;
        event.preventDefault();
        canvas.setPointerCapture(event.pointerId);
        if (axis === "y") this.amplitude.start(event);
        else this.drag = {x: event.clientX, offset: this.offset, axis: true};
        return;
      }
      if (event.shiftKey && event.button === 0 && canvas.closest("[data-time-zoom]")) {
        const start = this.plotFraction(event.clientX);
        if (!this.frame || start < 0 || start > 1) return;
        event.preventDefault();
        canvas.focus({preventScroll: true});
        canvas.setPointerCapture(event.pointerId);
        this.zoomBox = {id: event.pointerId, start, end: start};
        return;
      }
      const hit = this.hitMarker(event.clientX);
      if (hit) {
        this.markerDrag = hit;
        try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
        return;
      }
      const stats = this.hitStats(event.clientX);
      if (stats) {
        this.statsDrag = {edge: stats, x: event.clientX, x0: this.statsX0, x1: this.statsX1};
        try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
        return;
      }
      this.drag = {x: event.clientX, offset: this.offset};
      try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
    });
    let hovering = false;
    const clearHover = () => {
      if (!hovering) return;
      hovering = false;
      canvas.dispatchEvent(new CustomEvent("viewer-sample", {detail:null}));
    };
    for (const name of ["pointerleave", "pointerdown", "pointercancel", "wheel", "waveform-apply"]) {
      listen(name, clearHover);
    }
    listen("pointermove", event => {
      if (!this.frame || event.buttons || !canvas.parentElement?.dataset?.sampleHover) return;
      const y = event.clientY - canvas.getBoundingClientRect().top;
      const fraction = this.plotFraction(event.clientX);
      if (y < 19 || y > canvas.clientHeight - 31 || fraction < 0 || fraction > 1) return clearHover();
      const index = this.indexAt(event.clientX);
      if (index < this.frame.first_sample_index || index > this.frame.last_sample_index) return clearHover();
      const {first, last} = this.bounds();
      const position = (index - first) / (last - first);
      if (!(position >= 0 && position <= 1)) return clearHover();
      hovering = true;
      canvas.dispatchEvent(new CustomEvent("viewer-sample", {detail:{
        index, x:52 + position * (canvas.clientWidth - 65), right:position > .5
      }}));
    });
    listen("pointermove", event => {
      if (this.amplitude.drag) {
        this.amplitude.move(event, canvas.clientHeight - 50);
        this.draw();
        return;
      }
      if (this.zoomBox) {
        if (this.zoomBox.id !== event.pointerId) return;
        this.zoomBox.end = Math.max(0, Math.min(1, this.plotFraction(event.clientX)));
        this.draw();
        return;
      }
      if (this.markerDrag) {
        this.moveMarker(this.markerDrag, event.clientX);
        return;
      }
      if (this.statsDrag) {
        this.moveStats(this.statsDrag, event.clientX);
        return;
      }
      if (!this.drag) return;
      const delta = (event.clientX - this.drag.x) / Math.max(1, canvas.clientWidth - 65) / this.zoom;
      this.offset = Math.min(1 - 1 / this.zoom, Math.max(0, this.drag.offset + delta));
      this.publish();
      this.draw();
    });
    listen("pointercancel", () => { cancelZoom(); this.drag = null; this.markerDrag = null; this.statsDrag = null; });
    listen("lostpointercapture", event => {
      if (this.amplitude.drag?.id === event.pointerId) this.amplitude.drag = null;
      if (this.drag?.axis) this.drag = null;
    });
    listen("pointerup", event => {
      if (this.amplitude.drag) {
        if (event.pointerId === this.amplitude.drag.id) this.amplitude.drag = null;
        return;
      }
      if (this.zoomBox) {
        const {id, start} = this.zoomBox;
        if (id !== event.pointerId) return;
        this.zoomBox = null;
        const end = Math.max(0, Math.min(1, this.plotFraction(event.clientX)));
        const width = Math.abs(end - start);
        if (width * (canvas.clientWidth - 65) >= 5) {
          // Offset measures distance from the right edge in full-window units.
          const center = this.offset + (1 - (start + end) / 2) / this.zoom;
          this.zoom = Math.min(64, this.zoom / width);
          this.offset = Math.max(0, Math.min(1 - 1 / this.zoom, center - .5 / this.zoom));
          this.publish();
        }
        this.draw();
        return;
      }
      if (this.markerDrag) {
        this.moveMarker(this.markerDrag, event.clientX);
        this.markerDrag = null;
        return;
      }
      if (this.statsDrag) {
        this.moveStats(this.statsDrag, event.clientX);
        this.statsDrag = null;
        return;
      }
      if (this.drag && !this.drag.axis && Math.abs(event.clientX - this.drag.x) < 5 && !this.markerControls) placeCursor(event.clientX);
      this.drag = null;
      this.draw();
    });
    listen("click", event => {
      if (!this.inspect || axisAt(event) || this.markerControls || (event.shiftKey && canvas.closest("[data-time-zoom]"))) return;
      placeCursor(event.clientX);
    });
    listen("dblclick", event => {
      if (!this.inspect) return;
      const axis = axisAt(event);
      if (axis === "y") {
        this.amplitude.reset();
        this.draw();
      } else if (axis === "x") {
        this.zoom = 1;
        this.offset = 0;
        this.draw();
        this.publish();
      } else this.fit();
    });
  }

  setView(mode) {
    this.viewMode = mode;
    this.inspect = mode !== "follow";
    if (!this.inspect) {
      this.amplitude.reset();
      this.drag = null;
      this.zoomBox = null;
      this.zoom = 1;
      this.offset = 0;
      this.cursor = null;
      const hadMarker = this.markerX0 != null || this.markerX1 != null;
      this.markerX0 = null;
      this.markerX1 = null;
      if (hadMarker) this.emitMarkers();
      const hadStats = this.statsX0 != null || this.statsX1 != null;
      this.statsX0 = null;
      this.statsX1 = null;
      this.statsDrag = null;
      if (hadStats) this.emitStats();
    }
    this.draw();
  }

  setMarker(which, enabled) {
    const key = which === "x1" ? "markerX1" : "markerX0";
    if (!this.inspect || !this.frame || !enabled) {
      this[key] = null;
    } else {
      const {first, last} = this.bounds();
      const fraction = which === "x1" ? 2 / 3 : 1 / 3;
      this[key] = this.markerSample(first + (last - first) * fraction);
    }
    this.emitMarkers();
    this.draw();
  }

  publish() {
    if (!this.inspect) return;
    this.canvas.dispatchEvent(new CustomEvent("waveform-view",{bubbles:true,
      detail:{zoom:this.zoom,offset:this.offset,x0:this.markerX0,x1:this.markerX1}}));
  }

  emitMarkers() {
    this.publish();
    if (typeof this.onMarkers === "function") {
      this.onMarkers({x0: this.markerX0, x1: this.markerX1});
    }
  }

  plotFraction(clientX) {
    const {left} = this.canvas.getBoundingClientRect();
    return (clientX - left - 52) / Math.max(1, this.canvas.clientWidth - 65);
  }

  indexAt(clientX) {
    const {first, last} = this.bounds();
    const fraction = Math.min(1, Math.max(0, this.plotFraction(clientX)));
    return Math.round(first + fraction * (last - first));
  }

  hitMarker(clientX) {
    if (!this.frame) return null;
    const fraction = this.plotFraction(clientX);
    let best = null;
    for (const id of ["x0", "x1"]) {
      const index = id === "x0" ? this.markerX0 : this.markerX1;
      if (index == null) continue;
      const {first, last} = this.bounds();
      const markerFraction = (index - first) / Math.max(1, last - first);
      const dist = Math.abs(fraction - markerFraction) * Math.max(1, this.canvas.clientWidth - 65);
      if (dist <= 8 && (!best || dist < best.dist)) best = {id, dist};
    }
    return best ? best.id : null;
  }

  markerSample(index) {
    return Math.max(this.frame.first_sample_index, Math.min(this.frame.last_sample_index, Math.round(index)));
  }

  moveMarker(id, clientX) {
    const key = id === "x1" ? "markerX1" : "markerX0";
    if (!this.frame) return;
    this[key] = this.markerSample(this.indexAt(clientX));
    this.emitMarkers();
    this.draw();
  }

  setStats(enabled) {
    if (!enabled || !this.inspect || !this.frame) {
      const had = this.statsX0 != null || this.statsX1 != null;
      this.statsX0 = null;
      this.statsX1 = null;
      this.statsDrag = null;
      if (had) this.emitStats();
      this.draw();
      return;
    }
    const fullFirst = this.frame.first_sample_index;
    const fullLast = this.frame.last_sample_index;
    const missing = this.statsX0 == null || this.statsX1 == null;
    const outside = !missing && (
      this.statsX0 < fullFirst || this.statsX0 > fullLast
      || this.statsX1 < fullFirst || this.statsX1 > fullLast
    );
    if (missing || outside) {
      const {first, last} = this.bounds();
      const span = Math.max(1, last - first);
      this.statsX0 = first + span / 3;
      this.statsX1 = first + (2 * span) / 3;
    }
    this.emitStats();
    this.draw();
  }

  emitStats() {
    const next = this.statsX0 == null || this.statsX1 == null
      ? null
      : {x0: this.statsX0, x1: this.statsX1};
    const prev = this.emittedStats;
    if (prev === next) return;
    if (prev && next && prev.x0 === next.x0 && prev.x1 === next.x1) return;
    this.emittedStats = next;
    if (typeof this.onStatsRange === "function") this.onStatsRange(next);
  }

  hitStats(clientX) {
    if (this.statsX0 == null || this.statsX1 == null || !this.frame) return null;
    const {first, last} = this.bounds();
    const span = Math.max(1, last - first);
    const width = Math.max(1, this.canvas.clientWidth - 65);
    const fraction = this.plotFraction(clientX);
    const frac = index => (index - first) / span;
    const d0 = Math.abs(fraction - frac(this.statsX0)) * width;
    const d1 = Math.abs(fraction - frac(this.statsX1)) * width;
    if (d0 <= 8 && d0 <= d1) return "x0";
    if (d1 <= 8) return "x1";
    const lo = Math.min(frac(this.statsX0), frac(this.statsX1));
    const hi = Math.max(frac(this.statsX0), frac(this.statsX1));
    if (fraction >= lo && fraction <= hi) return "body";
    return null;
  }

  moveStats(drag, clientX) {
    if (!this.frame) return;
    const first = this.frame.first_sample_index;
    const last = this.frame.last_sample_index;
    if (drag.edge === "body") {
      const delta = this.indexAt(clientX) - this.indexAt(drag.x);
      const lo = Math.min(drag.x0, drag.x1);
      const hi = Math.max(drag.x0, drag.x1);
      const width = hi - lo;
      let nextLo = lo + delta;
      let nextHi = hi + delta;
      if (nextLo < first) { nextLo = first; nextHi = first + width; }
      if (nextHi > last) { nextHi = last; nextLo = Math.max(first, last - width); }
      const x0IsLo = drag.x0 <= drag.x1;
      this.statsX0 = x0IsLo ? nextLo : nextHi;
      this.statsX1 = x0IsLo ? nextHi : nextLo;
    } else if (drag.edge === "x1") {
      this.statsX1 = Math.min(last, Math.max(first, this.indexAt(clientX)));
    } else {
      this.statsX0 = Math.min(last, Math.max(first, this.indexAt(clientX)));
    }
    this.emitStats();
    this.draw();
  }

  timeNs(index) {
    if (!this.frame) return 0;
    const times = this.frame.sample_times_ns;
    if (times?.length) {
      const offset = index - this.frame.first_sample_index;
      const lo = Math.max(0, Math.min(times.length - 1, Math.floor(offset)));
      const hi = Math.max(0, Math.min(times.length - 1, Math.ceil(offset)));
      const a = times[lo], b = times[hi];
      if (a != null && b != null) return a + (b - a) * (offset - lo);
    }
    const span = Math.max(1, this.frame.last_sample_index - this.frame.first_sample_index);
    const rate = (this.frame.time_end_ns - this.frame.time_start_ns) / span;
    return this.frame.time_start_ns + (index - this.frame.first_sample_index) * rate;
  }

  markerTime(index) {
    if (!this.frame || index == null) return "";
    return (this.timeNs(index) / 1e9).toFixed(5);
  }

  fit() { this.amplitude.reset(); this.zoomBox = null; this.zoom = 1; this.offset = 0; this.draw(); this.publish(); }

  update(frame, series) { this.frame = frame; this.series = series; this.draw(); }

  bounds() {
    const span = Math.max(1, this.frame.last_sample_index - this.frame.first_sample_index);
    const axis = this.canvas.parentElement?.dataset;
    if (axis?.xMin && axis?.xMax && this.frame.time_end_ns>this.frame.time_start_ns) {
      const index = seconds => {
        const target = Number(seconds) * 1e9;
        if (!this.frame.sample_times_ns?.length) {
          return this.frame.first_sample_index +
            (target - this.frame.time_start_ns) * span / (this.frame.time_end_ns - this.frame.time_start_ns);
        }
        let best = this.frame.first_sample_index;
        for (let sample = this.frame.first_sample_index; sample <= this.frame.last_sample_index; sample++) {
          if (this.timeNs(sample) <= target) best = sample;
          else break;
        }
        return best;
      };
      const lo=index(axis.xMin), hi=index(axis.xMax);
      if (Number.isFinite(hi-lo) && hi>lo) {
        const end=hi-(hi-lo)*this.offset;
        return {first:end-(hi-lo)/this.zoom,last:end};
      }
    }
    const last = this.frame.last_sample_index - span * this.offset;
    return {first: last - span / this.zoom, last};
  }

  draw() {
    const c = this.canvas;
    c.dataset.view = this.viewMode;
    c.dataset.zoom = String(this.zoom);
    c.dataset.offset = String(this.offset);
    c.dataset.cursor = this.cursor == null ? "" : String(this.cursor);
    c.dataset.markerX0 = this.markerX0 == null ? "" : String(this.markerX0);
    c.dataset.markerX1 = this.markerX1 == null ? "" : String(this.markerX1);
    c.dataset.statsX0 = this.statsX0 == null ? "" : String(this.statsX0);
    c.dataset.statsX1 = this.statsX1 == null ? "" : String(this.statsX1);
    c.dataset.playhead = this.playhead == null ? "" : String(this.playhead);
    if (this.pendingDraw !== null) return;
    this.pendingDraw = requestAnimationFrame(() => {
      this.pendingDraw = null;
      this.paint();
    });
  }

  paint() {
    const {canvas: c, context: g} = this;
    const width = c.clientWidth, height = c.clientHeight;
    if (!width || !height) return;
    const scale = devicePixelRatio || 1;
    const pixelsX = Math.round(width * scale), pixelsY = Math.round(height * scale);
    if (c.width !== pixelsX || c.height !== pixelsY) { c.width = pixelsX; c.height = pixelsY; }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, height);
    const left = 52, top = 19, w = width - 65, h = height - (this.axisUnit === "s" ? 62 : 50);
    if (w <= 0 || h <= 0) return;
    const {first, last} = this.frame ? this.bounds() : {first: 0, last: 1};
    const timed = Boolean(this.frame?.sample_times_ns?.length);
    const timeFirst = timed ? this.timeNs(first) : 0;
    const timeLast = timed ? this.timeNs(last) : 1;
    const x = index => timed && timeLast > timeFirst
      ? left + (this.timeNs(index) - timeFirst) / (timeLast - timeFirst) * w
      : left + (index - first) / (last - first) * w;
    const decimation = this.frame?.decimation || {};
    const stride = Math.max(1, Math.ceil((decimation.source_samples || 128) / (decimation.display_points || 128)));
    const projected = projectFrame(this.series, first, last, w * scale, stride);
    let {min: ymin, max: ymax} = projected;
    const emptySeconds = !this.frame && this.axisUnit === "s";
    if (emptySeconds) {
      ymin = -0.1;
      ymax = 0.1;
    } else {
      const pad = Math.max((ymax - ymin) * .1, Math.abs(ymax) * 1e-6, 1e-12);
      ymin -= pad; ymax += pad;
    }
    const style = c.parentElement?.dataset;
    if (style?.yMin && style?.yMax && Number(style.yMax)>Number(style.yMin)) {
      ymin=Number(style.yMin); ymax=Number(style.yMax);
    }
    if (style?.timeZoom) {
      const range = this.amplitude.resolve(ymin, ymax, [style.yMin, style.yMax].join(":"));
      ymin = range.min;
      ymax = range.max;
      c.dataset.amplitudeMin = String(ymin);
      c.dataset.amplitudeMax = String(ymax);
      c.dataset.amplitudeMode = this.amplitude.override ? "inspect" : "base";
    } else if (c.dataset.amplitudeMode) {
      delete c.dataset.amplitudeMin;
      delete c.dataset.amplitudeMax;
      delete c.dataset.amplitudeMode;
    }
    const y = value => top + (ymax - value) / (ymax - ymin) * h;
    g.strokeStyle = c.parentElement?.dataset?.grid === "false" ? "transparent" : "#e4ebf3"; g.fillStyle = "#52667a";
    g.font = "11px system-ui";
    for (let i = 0; i <= 8; i++) {
      const px = left + i * w / 8;
      g.beginPath(); g.moveTo(px, top); g.lineTo(px, top + h); g.stroke();
      if ((this.frame || emptySeconds) && i % 2 === 0) {
        const index = first + i * (last - first) / 8;
        const ms = this.timeNs(index) / 1e6;
        g.textAlign = i === 8 ? "right" : "center";
        const label = emptySeconds ? (-1 + 11 * i / 8).toFixed(3)
          : this.axisLabel ? this.axisLabel(index)
          : this.axisUnit === "s" ? (this.timeNs(index) / 1e9).toFixed(3)
          : Number(ms.toPrecision(6)) + " ms";
        g.fillText(label, px, top + h + 20);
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
    if (this.axisUnit === "s") {
      g.fillStyle = "#52667a";
      g.textAlign = "center";
      g.fillText("time[s]", left + w / 2, top + h + 36);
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
    g.save();
    if (style?.dash==="true") g.setLineDash([6,4]);
    drawTraces(g, projected.traces, x, y, Number(style?.width)||1.2, this.sampleMarkers);
    g.restore();
    if (this.statsX0 != null && this.statsX1 != null && this.frame) {
      const leftEdge = x(Math.min(this.statsX0, this.statsX1));
      const rightEdge = x(Math.max(this.statsX0, this.statsX1));
      g.fillStyle = "rgba(38, 245, 230, 0.45)";
      g.strokeStyle = "rgba(38, 245, 230, 0.95)";
      g.lineWidth = 1;
      g.fillRect(leftEdge, top, Math.max(1, rightEdge - leftEdge), h);
      g.strokeRect(leftEdge, top, Math.max(1, rightEdge - leftEdge), h);
    }
    if (this.cursor !== null) {
      g.strokeStyle = "#4e6175"; g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(x(this.cursor), top); g.lineTo(x(this.cursor), top + h); g.stroke();
      g.setLineDash([]);
    }
    if (this.playhead != null && this.frame) {
      const px = x(this.playhead);
      g.strokeStyle = "#c47b00"; g.lineWidth = 1.5; g.setLineDash([2, 2]);
      g.beginPath(); g.moveTo(px, top); g.lineTo(px, top + h); g.stroke();
      g.setLineDash([]);
      g.fillStyle = "#c47b00"; g.textAlign = "left";
      const label = c.parentElement?.dataset?.playheadLabel || "回放";
      g.fillText(`${label} ${this.markerTime(this.playhead)}`, px + 6, top + h - 8);
    }
    const drawMarker = (index, color, text, align, yOffset) => {
      if (index == null) return;
      const px = x(index);
      g.strokeStyle = color; g.lineWidth = 1.5; g.setLineDash([]);
      g.beginPath(); g.moveTo(px, top); g.lineTo(px, top + h); g.stroke();
      g.fillStyle = color; g.textAlign = align;
      g.fillText(text, px + (align === "right" ? -6 : 6), top + yOffset);
    };
    drawMarker(this.markerX0, "#e23b3b", `x0 ${this.markerTime(this.markerX0)}`, "right", 14);
    drawMarker(this.markerX1, "#00a3ad", `x1 ${this.markerTime(this.markerX1)}`, "left", 14);
    if (this.markerX0 != null && this.markerX1 != null) {
      const delta = (Number(this.markerTime(this.markerX1)) - Number(this.markerTime(this.markerX0))).toFixed(5);
      g.fillStyle = "#00a3ad"; g.textAlign = "left";
      g.fillText(`x1-x0 ${delta}`, x(this.markerX1) + 6, top + 28);
    }
    for (const index of [this.markerX0, this.markerX1]) {
      if (index == null) continue;
      for (const series of this.series) {
        const point = series.points.find(p => p.sample_index === index);
        if (!point || point.min == null || point.min !== point.max) continue;
        g.fillStyle = "#fff"; g.strokeStyle = series.color; g.lineWidth = 1.5;
        g.beginPath();
        g.arc(x(index), y(point.min), 3.5, 0, Math.PI * 2);
        g.fill(); g.stroke();
      }
    }
    if (this.zoomBox) {
      const {start, end} = this.zoomBox;
      const x0 = left + Math.min(start, end) * w;
      const span = Math.abs(end - start) * w;
      g.fillStyle = "rgba(40,125,225,.18)";
      g.strokeStyle = "#287de1";
      g.lineWidth = 1;
      g.fillRect(x0, top, span, h);
      g.strokeRect(x0, top, span, h);
    }
    g.restore();
  }

  close() {
    this.events.abort();
    this.observer.disconnect();
    if (this.pendingDraw !== null) cancelAnimationFrame(this.pendingDraw);
  }
}
