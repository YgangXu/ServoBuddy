/** Tool parameter collection and command-bar / panel visibility. */

import {state} from "./state.js";
import {BINARY_OPS, $, OPERATION_TEMPLATES, TOOL_LABEL} from "./util.js";
import {setRange} from "./range.js";

/** Quick-access transform ops that have their own command-bar buttons. */
const QUICK_OPS = new Set(["filter", "derivative", "integral", "detrend"]);
const DEFAULT_TOOL = "statistics";

export function qualityPolicy() {
  return $("quality-policy").value === "valid_saturated"
    ? {include_codes: [0, 2], exclude_codes: [1, 3, 4]}
    : {include_codes: [0], exclude_codes: [1, 2, 3, 4]};
}

export function snapshot(item, channelId, first) {
  return {dataset_id: item.dataset_id, manifest_hash: item.manifest_hash, channel_id: channelId, first};
}

export function comparisonSelection() {
  if (!state.comparison) throw new Error("请选择对比数据集与通道");
  return snapshot(state.comparison, $("compare-channel").value, Number($("compare-first").value));
}

function parseBands(value) {
  if (!value.trim()) return undefined;
  return value.split(",").map(part => {
    const edges = part.trim().split("-").map(Number);
    if (edges.length !== 2 || edges.some(edge => !Number.isFinite(edge))) {
      throw new Error(`频带格式错误：${part}`);
    }
    return edges;
  });
}

export function parseJson(id, label) {
  try {
    return JSON.parse($(id).value || "{}");
  } catch {
    throw new Error(`${label} 不是合法 JSON`);
  }
}

export function toolParameters(tool) {
  const body = {tool};
  if (tool === "statistics") body.variance_mode = $("variance-mode").value;
  if (tool === "fft") {
    Object.assign(body, {
      method: $("spectral-method").value,
      nfft: Number($("nfft").value),
      window: $("window-function").value,
      detrend: $("detrend").value,
      zero_pad: $("zero-pad").checked,
      peak_count: Number($("peak-count").value),
    });
    const bands = parseBands($("bands").value);
    if (bands) body.bands = bands;
    if (body.method === "welch") {
      body.segment_length = Number($("segment-length").value);
      body.overlap = Number($("overlap").value);
    }
  }
  if (tool === "stft") {
    Object.assign(body, {
      window: $("stft-window").value,
      segment_length: Number($("stft-segment").value),
      hop: Number($("stft-hop").value),
      scaling: $("stft-scaling").value,
    });
  }
  if (tool === "compare") {
    Object.assign(body, {comparison: comparisonSelection(), alignment: $("alignment").value});
    if ($("compare-xcorr").checked) body.max_lag = Number($("max-lag").value);
  }
  if (tool === "correlation") {
    Object.assign(body, {max_lag: Number($("max-lag").value), normalization: $("normalization").value});
    if ($("correlation-mode").value === "cross") {
      Object.assign(body, {comparison: comparisonSelection(), alignment: $("alignment").value});
    }
  }
  if (tool === "transient") {
    Object.assign(body, {
      low_pct: Number($("low-pct").value),
      high_pct: Number($("high-pct").value),
      settling_band_pct: Number($("settling-band").value),
    });
  }
  if (tool === "transform") {
    const operation = $("operation").value;
    Object.assign(body, {operation, parameters: parseJson("operation-parameters", "参数")});
    if ($("output-name").value.trim()) body.output_name = $("output-name").value.trim();
    if (BINARY_OPS.has(operation)) {
      Object.assign(body, {comparison: comparisonSelection(), alignment: $("alignment").value});
    }
  }
  return body;
}

export function updateToolPanels() {
  const tool = $("tool").value;
  const show = {
    "statistics-settings": tool === "statistics",
    "fft-settings": tool === "fft",
    "stft-settings": tool === "stft",
    "correlation-settings": tool === "correlation",
    "lag-settings": tool === "correlation" || tool === "compare",
    "transient-settings": tool === "transient",
    "transform-settings": tool === "transform",
    "compare-settings": tool === "compare"
      || (tool === "correlation" && $("correlation-mode").value === "cross")
      || (tool === "transform" && BINARY_OPS.has($("operation").value)),
  };
  for (const [id, visible] of Object.entries(show)) $(id).hidden = !visible;
  $("welch-settings").hidden = $("spectral-method").value !== "welch";
  $("compare-xcorr-label").hidden = tool !== "compare";
  localStorage.setItem("servobuddy.analysis.tool", tool);
  syncCommandBar(tool);
  if (state.inspection && !state.result) {
    setRange(Number($("first").value), Number($("count").value));
  }
}

function currentHint(tool = $("tool").value) {
  if (tool === "transform") {
    const op = $("operation").value;
    const labels = {
      filter: "滤波", derivative: "微分", integral: "积分", detrend: "去趋势",
      abs: "绝对值", square: "平方", sqrt: "平方根", scale: "比例/偏置",
      add: "相加", subtract: "相减", multiply: "相乘", divide: "相除",
      normalize: "归一化", decimate: "降采样", upsample: "升采样", time_shift: "时间平移",
    };
    return `当前：派生 · ${labels[op] || op} · 点「运行」生成新通道（上排原始 / 下排预览）`;
  }
  return `当前：分析 · ${TOOL_LABEL[tool] || tool} · 点「运行」出指标/结果图（不新建通道）`;
}

export function syncCommandBar(tool = $("tool").value) {
  const operation = $("operation").value;
  const quick = tool === "transform" && QUICK_OPS.has(operation);
  for (const button of document.querySelectorAll("[data-tool]")) {
    // "更多" lights only for transform ops that are not on the quick bar.
    const on = button.dataset.tool === "transform"
      ? tool === "transform" && !quick
      : button.dataset.tool === tool;
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
  for (const button of document.querySelectorAll("[data-operation]")) {
    const on = tool === "transform" && operation === button.dataset.operation;
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const hint = $("cmd-current");
  if (hint) hint.textContent = currentHint(tool);
  const runLabel = tool === "transform" ? "生成派生" : "运行分析";
  if ($("cmd-run")) $("cmd-run").textContent = runLabel;
  if ($("run-analysis")) $("run-analysis").textContent = runLabel;
}

export function selectTool(tool) {
  if (tool === "transform") {
    // Quick-op active → "更多" just focuses the general transform panel (no toggle-off).
    if ($("tool").value === "transform" && QUICK_OPS.has($("operation").value)) {
      updateToolPanels();
      return;
    }
    // Second click on "更多" itself clears back to statistics.
    if ($("tool").value === "transform") {
      $("tool").value = DEFAULT_TOOL;
      updateToolPanels();
      return;
    }
    $("tool").value = "transform";
    updateToolPanels();
    return;
  }
  // Second click on the same analysis tool clears back to statistics.
  if ($("tool").value === tool && tool !== DEFAULT_TOOL) {
    $("tool").value = DEFAULT_TOOL;
  } else {
    $("tool").value = tool;
  }
  updateToolPanels();
}

export function selectOperation(operation) {
  // Processing ops stay selected on re-click (switching ops just changes the choice).
  // Execution always requires 运行 — avoids hiding the process preview by accident.
  $("operation").value = operation;
  $("operation-parameters").value = JSON.stringify(OPERATION_TEMPLATES[operation] || {}, null, 1);
  $("tool").value = "transform";
  updateToolPanels();
}

export function mountCommandBar() {
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.addEventListener("click", () => selectTool(button.dataset.tool));
  }
  for (const button of document.querySelectorAll("[data-operation]")) {
    button.addEventListener("click", () => selectOperation(button.dataset.operation));
  }
}
