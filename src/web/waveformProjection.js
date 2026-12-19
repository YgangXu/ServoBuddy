/** Keep extrema and line order inside each pixel. Never merge across a quality gap. */
export function projectRuns(points, first, last, width, stride) {
  const runs = [];
  let run = [];
  let group = [];
  let column = -1;
  const scale = Math.max(1, width) / Math.max(1, last - first);

  function flushColumn() {
    if (!group.length) return;
    let low = 0, high = 0;
    for (let i = 1; i < group.length; i++) {
      if (group[i].min < group[low].min) low = i;
      if (group[i].max > group[high].max) high = i;
    }
    for (let i = 0; i < group.length; i++) {
      if (i === 0 || i === low || i === high || i === group.length - 1) run.push(group[i]);
    }
    group = [];
  }

  function finish() {
    flushColumn();
    if (run.length) runs.push(run);
    run = [];
  }

  let previous;
  for (const point of points) {
    const index = point.sample_index;
    if (index < first - stride) continue;
    if (index > last + stride) break;
    if (!Number.isFinite(point.min) || !Number.isFinite(point.max)) {
      finish();
      previous = undefined;
      continue;
    }
    if (previous !== undefined && index - previous > stride) finish();
    const next = Math.floor((index - first) * scale);
    if (next !== column) flushColumn();
    column = next;
    group.push(point);
    previous = index;
  }
  finish();
  return runs;
}

export function projectFrame(series, first, last, width, stride) {
  let min = Infinity, max = -Infinity;
  const traces = series.map(item => {
    const runs = projectRuns(item.points, first, last, width, stride);
    for (const run of runs) {
      if (run[0].sample_index > last || run[run.length - 1].sample_index < first) continue;
      for (const p of run) {
        min = Math.min(min, p.min);
        max = Math.max(max, p.max);
      }
    }
    return {color: item.color, runs, ...(item.strokeWidth == null ? {} :
      {strokeWidth: item.strokeWidth, dashed: item.dashed})};
  });
  return {traces, min: min === Infinity ? -1 : min, max: max === -Infinity ? 1 : max};
}

export function drawTraces(g, traces, x, y, width = 1.2, sampleMarkers = false) {
  for (const {color, runs, strokeWidth, dashed} of traces) {
    g.fillStyle = color; g.strokeStyle = color; g.lineWidth = strokeWidth ?? width;
    if (dashed !== undefined) g.setLineDash(dashed ? [6, 4] : []);
    for (const part of runs) {
      if (part.length === 1) {
        const p = part[0];
        g.beginPath(); g.moveTo(x(p.sample_index), y(p.min)); g.lineTo(x(p.sample_index), y(p.max) - 0.6); g.stroke();
        if (sampleMarkers && p.min === p.max) {
          g.beginPath(); g.arc(x(p.sample_index), y(p.min), 2, 0, Math.PI * 2); g.fill();
        }
        continue;
      }
      const line = key => {
        g.beginPath();
        g.moveTo(x(part[0].sample_index), y(part[0][key]));
        for (let i = 1; i < part.length; i++) g.lineTo(x(part[i].sample_index), y(part[i][key]));
        g.stroke();
      };
      line("max");
      if (sampleMarkers && part.every(p => p.min === p.max)) {
        g.setLineDash([]);
        for (const p of part) {
          g.beginPath(); g.arc(x(p.sample_index), y(p.min), 2, 0, Math.PI * 2); g.fill();
        }
        if (dashed !== undefined) g.setLineDash(dashed ? [6, 4] : []);
      }
      if (part.every(p => p.min === p.max)) continue;
      for (let i = part.length - 1; i >= 0; i--) g.lineTo(x(part[i].sample_index), y(part[i].min));
      g.closePath();
      g.globalAlpha = 0.3; g.fill(); g.globalAlpha = 1;
      line("min");
    }
  }
}
