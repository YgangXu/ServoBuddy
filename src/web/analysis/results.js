/** Result presentation: metrics panel, features, provenance, and bottom results table. */

import {amplitude, compared, drawStft, psd, showSeries, showWaveform, waveform} from "./charts.js";
import {showBottomTab} from "./layout.js";
import {renderDatasets, renderRuns, refreshDatasets, refreshRuns} from "./nav.js";
import {syncRange} from "./range.js";
import {state} from "./state.js";
import {command, request} from "./api.js";
import {
  $, COLORS, METRIC_LABEL, TOOL_LABEL, datasetTitle, node, number, text, unitLabel,
} from "./util.js";

let openDatasetHook = async () => {};
let showInspectionHook = () => {};
let loadRowsHook = async () => {};
let setRunnableHook = () => {};

export function bindResultHandlers({openDataset, showInspection, loadRows, setRunnable}) {
  openDatasetHook = openDataset;
  showInspectionHook = showInspection;
  loadRowsHook = loadRows;
  setRunnableHook = setRunnable;
}

export function clearResult() {
  state.result = null;
  state.series = [];
  $("metrics").replaceChildren();
  if ($("metrics-empty")) $("metrics-empty").hidden = false;
  for (const id of ["spectral", "comparison-chart", "stft-panel", "features", "open-derived"]) {
    $(id).hidden = true;
  }
  $("export").disabled = true;
  text("provenance", "尚未选择分析。");
  text("analysis-warning", "");
  text("cursor-readout", "");
  setRunnableHook();
  renderResultTable();
}

const META_METRIC_KEYS = new Set([
  "algorithm_version", "implementation_version", "dependency_versions", "variance_mode",
]);
const TIME_DOMAIN_KEYS = new Set([
  "mean", "median", "minimum", "maximum", "peak", "peak_to_peak", "rms",
  "variance", "standard_deviation", "skewness", "kurtosis_excess", "crest_factor",
  "total_samples", "valid_samples", "excluded_samples", "variance_mode",
]);
const PREFERRED_ORDER = [
  "mean", "median", "minimum", "maximum", "peak", "peak_to_peak", "rms",
  "variance", "standard_deviation", "skewness", "kurtosis_excess", "crest_factor",
  "dominant_frequency_hz", "dominant_amplitude", "snr_db", "sinad_db", "thd_ratio",
  "noise_rms", "frequency_resolution_hz", "true_resolution_hz", "enbw_hz", "total_psd_power",
  "pearson_r", "spearman_rho", "rmse", "max_abs_error", "best_lag_s", "best_lag_samples",
  "rise_time_s", "overshoot_pct", "settling_time_s",
  "total_samples", "valid_samples", "excluded_samples", "segment_count", "frame_count",
];

function collectEntries(saved) {
  // Non-statistics tools should not surface the raw time-domain summary block again.
  const skipTimeDomain = !["statistics"].includes(saved.tool);
  let entries = saved.metric_entries?.length
    ? saved.metric_entries.map(item => [item.name, item.value, item.unit])
    : skipTimeDomain ? [] : PREFERRED_ORDER.filter(key => key in saved.metrics)
      .map(key => [key, saved.metrics[key], saved.metric_units?.[key]]);
  for (const [key, value] of Object.entries(saved.metrics)) {
    if (value !== null && typeof value === "object") continue;
    if (META_METRIC_KEYS.has(key) || key.endsWith("_version")) continue;
    if (skipTimeDomain && TIME_DOMAIN_KEYS.has(key) && !["valid_samples", "excluded_samples"].includes(key)) continue;
    if (!entries.some(item => item[0] === key)) entries.push([key, value, saved.metric_units?.[key]]);
  }
  if (saved.metrics.output) {
    for (const [key, value] of Object.entries(saved.metrics.output)) {
      if (typeof value !== "object") entries.push([`output_${key}`, value, saved.metrics.derived?.unit]);
    }
  }
  entries = entries.filter(([key]) => !META_METRIC_KEYS.has(key) && !key.endsWith("_version"));
  entries.sort((a, b) => {
    const ai = PREFERRED_ORDER.indexOf(a[0].replace(/^output_/, ""));
    const bi = PREFERRED_ORDER.indexOf(b[0].replace(/^output_/, ""));
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });
  return entries;
}

export function renderMetrics(saved) {
  const entries = collectEntries(saved);
  $("metrics").replaceChildren(...entries.map(([key, value, unit]) => {
    const row = node("div");
    const label = node("dt");
    label.append(node("span", key.replaceAll("_", " ")));
    const chinese = METRIC_LABEL[key] || METRIC_LABEL[key.replace(/^output_/, "")];
    if (chinese) label.append(node("small", key.startsWith("output_") ? `输出${chinese}` : chinese));
    const prettyUnit = unit && unit !== "1" ? unitLabel(unit) : unit === "1" ? "无量纲" : "";
    const suffix = prettyUnit && typeof value === "number" ? ` ${prettyUnit}` : "";
    row.append(label, node("dd", `${number(value)}${suffix}`));
    return row;
  }));
  if ($("metrics-empty")) $("metrics-empty").hidden = entries.length > 0;
}

export function showFeatures(metrics) {
  const rows = [];
  for (const peak of metrics.peaks || []) {
    rows.push(["峰值", peak.frequency_hz, peak.amplitude,
      `突出度 ${number(peak.prominence)} · 半高宽 ${number(peak.width_hz)} Hz`]);
  }
  for (const item of metrics.harmonics || []) {
    rows.push([`谐波 H${item.order}`, item.frequency_hz, item.amplitude, ""]);
  }
  for (const band of metrics.bands || []) {
    rows.push([`频带 ${band.f_lo_hz}–${band.f_hi_hz} Hz`, null, band.rms, `功率 ${number(band.power)}`]);
  }
  $("feature-rows").replaceChildren(...rows.map(cells => {
    const row = node("tr");
    cells.forEach((value, index) => row.append(node("td", index === 0 || index === 3 ? value : number(value))));
    return row;
  }));
  $("features").hidden = !rows.length;
  // Keep the results tab (with 结果摘要) in view; features stay available as a sibling tab.
}

async function readSeries(saved) {
  const bins = [];
  for (let offset = 0; offset < saved.series_count; offset += 512) {
    const page = await request(`${saved.series_ref}?offset=${offset}&count=512`);
    bins.push(...page.bins);
  }
  return bins;
}

export function drawSecondChart() {
  const column = Number($("second-column").value);
  const unit = state.result?.sources[0].unit;
  const titles = {
    2: ["功率谱密度", unit ? `${unit}²/Hz` : "单位未指定"],
    3: ["幅值谱密度", unit ? `${unit}/√Hz` : "单位未指定"],
    4: ["相位", "rad（低于阈值的频点不显示）"],
  };
  text("second-title", titles[column][0]);
  text("psd-unit", titles[column][1]);
  showSeries(psd, state.series, column, COLORS[1]);
}

function summaryText(entries) {
  return entries.slice(0, 3).map(([key, value, unit]) => {
    const label = METRIC_LABEL[key] || key.replaceAll("_", " ");
    const suffix = unit && typeof value === "number" ? ` ${unit}` : "";
    return `${label} ${number(value)}${suffix}`;
  }).join(" · ");
}

export function rememberResultRow(saved) {
  const entries = collectEntries(saved);
  const source = saved.sources[0];
  const row = {
    id: saved.analysis_result_id,
    tool: saved.tool,
    label: `${TOOL_LABEL[saved.tool] || saved.tool} ${saved.analysis_result_id.slice(0, 8)}`,
    channel: source.channel_name,
    unit: source.unit,
    count: source.count,
    summary: summaryText(entries),
    entries,
    created_at: saved.created_at || "",
  };
  state.resultRows = [row, ...state.resultRows.filter(item => item.id !== row.id)].slice(0, 40);
  state.selectedResultIds.add(row.id);
  renderResultTable();
}

export function renderResultTable() {
  const body = $("result-rows");
  if (!body) return;
  if (!state.resultRows.length) {
    body.replaceChildren();
    text("result-empty", "运行分析后，结果会按行累积在这里。");
    $("result-empty").hidden = false;
    return;
  }
  $("result-empty").hidden = true;
  body.replaceChildren(...state.resultRows.map(row => {
    const tr = node("tr");
    tr.className = state.result?.analysis_result_id === row.id ? "is-active" : "";
    const check = node("input");
    check.type = "checkbox";
    check.checked = state.selectedResultIds.has(row.id);
    check.setAttribute("aria-label", `对比 ${row.label}`);
    check.onclick = event => event.stopPropagation();
    check.onchange = () => {
      if (check.checked) state.selectedResultIds.add(row.id);
      else state.selectedResultIds.delete(row.id);
    };
    const box = node("td");
    box.append(check);
    tr.append(
      box,
      node("td", row.label),
      node("td", TOOL_LABEL[row.tool] || row.tool),
      node("td", `${row.channel}${row.unit ? ` (${unitLabel(row.unit)})` : ""}`),
      node("td", row.summary),
      node("td", String(row.count)),
    );
    tr.onclick = () => {
      const match = state.runs.find(item => item.analysis_run_id === row.id);
      if (match) command(() => openRunFromTable(match));
    };
    return tr;
  }));
}

let openRunFromTable = async () => {};
export function bindOpenRun(fn) {
  openRunFromTable = fn;
}

export async function showResult(saved) {
  clearResult();
  state.result = saved;
  const firstSource = saved.sources[0];
  state.channel = state.inspection.channels.find(item => item.channel_id === firstSource.channel_id)
    || state.channel;
  state.selectedIds = new Set([state.channel.channel_id]);
  $("first").value = firstSource.first;
  $("count").value = firstSource.count;
  syncRange();
  state.primaryPeriod = firstSource.time_base.period_ns;
  showInspectionHook();
  await loadRowsHook(firstSource.first);
  const paired = saved.sources.length > 1;
  const derivedPreview = saved.tool === "transform" ? saved.previews[saved.previews.length - 1] : null;
  const processOp = {
    filter: "滤波", derivative: "微分", integral: "积分", detrend: "去趋势",
  }[saved.parameters?.operation] || saved.parameters?.operation || "派生";
  // Row 1 = input/original; keep absolute time so it stays the stable reference.
  showWaveform(waveform, saved.previews[0], firstSource, COLORS[0], paired && !derivedPreview);
  if (derivedPreview && !paired) {
    text("waveform-title", `原始 · ${firstSource.channel_name} (${unitLabel(firstSource.unit)})`);
    text("axes-note", "样本时间 · ms · 上排=原始（未改写）；勾选可叠加其它通道");
  } else {
    text("waveform-title", `时域 · ${firstSource.channel_name} (${unitLabel(firstSource.unit)})`);
    text("axes-note", paired ? "相对样本时间 · ms" : "样本时间 · ms · 勾选通道可叠加");
  }
  if (paired && saved.previews[1]) {
    const other = saved.sources[1];
    $("comparison-chart").hidden = false;
    text("comparison-title", `${other.channel_name} · ${datasetTitle(state.datasets.find(item => item.dataset_id === other.dataset_id) || other)} (${unitLabel(other.unit)})`);
    text("comparison-note", saved.parameters?.alignment === "time" ? "绝对时间对齐" : "相对样本时间");
    showWaveform(compared, saved.previews[1], other, COLORS[1], true);
  }
  if (derivedPreview && !paired) {
    const derived = saved.metrics.derived;
    $("comparison-chart").hidden = false;
    text("comparison-title", `派生 · ${processOp} · ${derived.channel_name} (${unitLabel(derived.unit)})`);
    text("comparison-note", "已新建派生数据集；也可在左侧勾选该通道叠到上排");
    state.primaryPeriod = firstSource.time_base.period_ns;
    showWaveform(compared, derivedPreview, {first: 0}, COLORS[2], false);
  }
  if (saved.metrics.derived) {
    $("open-derived").hidden = false;
    $("open-derived").onclick = () => command(async () => {
      await refreshDatasets();
      await openDatasetHook(saved.metrics.derived.dataset_id);
    });
  }
  $("analysis-empty").hidden = true;
  renderMetrics(saved);
  rememberResultRow(saved);
  showBottomTab("results");
  const counts = saved.metrics.quality_counts;
  const qualityText = counts
    ? `质量计数 VALID ${counts["0"] || 0} / MISSING ${counts["1"] || 0} / SAT ${counts["2"] || 0} / DEC ${counts["3"] || 0} / CLK ${counts["4"] || 0}`
    : "";
  text("analysis-warning", [qualityText, ...saved.warnings, ...saved.limitations].filter(Boolean).join(" "));
  const versions = Object.entries(saved.dependency_versions || {}).map(([key, value]) => `${key} ${value}`).join(" · ");
  const provenance = [
    node("p", `结果 ${saved.analysis_result_id} · ${versions || saved.algorithm_version}`),
    ...saved.sources.map(item => node("p",
      `数据集 ${item.dataset_id} · ${item.channel_name} · 样本 ${item.first}–${item.first + item.count - 1} · SHA-256 ${item.manifest_hash}`)),
  ];
  if (saved.metrics.derived) {
    const derived = saved.metrics.derived;
    provenance.push(node("p",
      `派生数据集 ${derived.dataset_id} · ${derived.operation} · 单位规则 ${derived.unit_rule} · SHA-256 ${derived.manifest_hash}`));
  }
  for (const step of saved.workflow?.nodes || []) {
    const output = step.output ? ` → ${step.output.dataset_id.slice(0, 8)}` : "";
    provenance.push(node("p",
      `工作流节点 ${step.node} · ${step.operation || step.tool} · ${step.input.dataset_id.slice(0, 8)}${output} · ${step.version}`));
  }
  $("provenance").replaceChildren(...provenance);

  if (saved.bins || saved.series_ref) {
    state.series = saved.bins || await readSeries(saved);
    const metrics = saved.metrics;
    if (saved.tool === "stft") {
      $("stft-panel").hidden = false;
      requestAnimationFrame(() => drawStft(state.series, metrics));
    } else if (saved.tool === "fft") {
      const spacing = metrics.frequency_resolution_hz;
      state.axisLabel = index => `${(index * spacing).toPrecision(4)} Hz`;
      text("first-chart-title", "幅度谱");
      $("second-chart").hidden = false;
      $("second-column").value = "2";
      text("amplitude-unit", firstSource.unit || "单位未指定");
      $("spectral").hidden = false;
      showSeries(amplitude, state.series, 1, COLORS[0]);
      drawSecondChart();
      showFeatures(metrics);
    } else {
      state.axisLabel = index => `${state.series[Math.round(index)]?.[0] ?? ""} 样本`;
      text("first-chart-title", "相关函数（正滞后 = 第二信号滞后）");
      $("second-chart").hidden = true;
      text("amplitude-unit", saved.parameters?.normalization || "coefficient");
      $("spectral").hidden = false;
      showSeries(amplitude, state.series, 1, COLORS[0]);
    }
  }
  $("export").disabled = false;
  renderDatasets();
  renderRuns();
  setRunnableHook();
}

export async function presentArtifact(artifactId) {
  const saved = await request(`/api/v1/artifacts/${artifactId}/content`);
  await presentResult(saved);
  await refreshRuns();
  if (saved.tool === "transform") await refreshDatasets();
}

export async function presentResult(saved) {
  const source = saved.sources[0];
  if (state.inspection?.dataset_id !== source.dataset_id) {
    await openDatasetHook(source.dataset_id, source.channel_id);
  }
  await showResult(saved);
}

export function renderDatasetDetails() {
  const item = state.inspection;
  if (!item) {
    $("dataset-details").replaceChildren();
    return;
  }
  const counts = item.integrity;
  const source = item.source || {};
  const origin = source.type === "derived"
    ? `派生 · ${source.derivation?.operation} ← ${source.derivation?.source_refs?.map(ref => ref.dataset_id.slice(0, 8)).join(", ")}`
    : source.type === "import" ? `导入 · ${source.provenance?.original_filename || source.provenance?.adapter_name}`
    : `${source.type} ${source.source_version}`;
  const detail = [
    ["完整性", "已校验完成"], ["采样率", `${item.rate_hz} Hz`],
    ["样本数", counts.total_sample_count], ["时长", `${(item.duration_ns / 1e9).toFixed(3)} s`],
    ["首/末样本", `${item.first} / ${item.end - 1}`],
    ["时间范围", `${(item.start_time_ns / 1e6).toFixed(3)} 至 ${(item.end_time_ns / 1e6).toFixed(3)} ms`],
    ["创建时间 UTC", item.created_at], ["完成时间 UTC", item.finalized_at],
    ["时钟", item.time_base.clock_domain], ["源侧缺失样本", counts.dropped_sample_count],
    ["同步", item.synchronization], ["来源", origin],
  ];
  $("dataset-details").replaceChildren(...detail.map(([label, value]) => {
    const cell = node("div", undefined, "detail");
    cell.append(node("small", label), node("strong", value));
    return cell;
  }));
}
