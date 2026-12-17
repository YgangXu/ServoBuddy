/** Analysis-range helpers and overview highlight sync. */

import {overview, waveform} from "./charts.js";
import {state} from "./state.js";
import {$, clamp, number, text} from "./util.js";

export function toolLimit() {
  return $("tool").value === "fft" ? 8192 : 32768;
}

export function fitNfft(count) {
  if ($("tool").value !== "fft" || $("spectral-method").value !== "periodogram") return;
  const needed = Math.min(8192, 2 ** Math.ceil(Math.log2(Math.max(16, count))));
  if (Number($("nfft").value) < needed) $("nfft").value = String(needed);
}

export function setRange(first, count) {
  if (!state.inspection) return;
  first = clamp(Math.round(first), state.inspection.first, state.inspection.end - 1);
  count = clamp(Math.round(count), 1, Math.min(toolLimit(), state.inspection.end - first));
  $("first").value = first;
  $("count").value = count;
  fitNfft(count);
  syncRange();
}

export function syncRange() {
  if (!state.inspection) {
    text("range-hint", "打开数据集后自动选择全部样本。");
    overview.setSelection(null);
    return;
  }
  const first = Number($("first").value);
  const count = Number($("count").value);
  const selection = {from: first, to: first + count - 1};
  if (!state.result) {
    waveform.highlight = selection;
    waveform.draw();
  }
  overview.setSelection(selection);
  const {t0_ns: t0, period_ns: period} = state.inspection.time_base;
  const seconds = index => `${number(Number(((t0 + index * period) / 1e9).toFixed(6)))} s`;
  const total = state.inspection.end - state.inspection.first;
  const capped = count === toolLimit() && count < state.inspection.end - first
    ? ` · 当前工具单次最多 ${toolLimit()} 样本` : "";
  text("range-hint", `${seconds(first)} – ${seconds(first + count - 1)} · ${count} / ${total} 样本${capped}`);
}

export function overviewWindow() {
  const total = state.inspection.end - state.inspection.first;
  if (total <= 65536) return {start: state.inspection.first, count: total};
  return {
    start: clamp(Number($("first").value), state.inspection.first, state.inspection.end - 65536),
    count: 65536,
  };
}
