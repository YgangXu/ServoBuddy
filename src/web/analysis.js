import {Waveform} from "/waveform.js";
import {mountTaskCenter} from "/task-center.js";

const $ = id => document.getElementById(id);
const datasetPath = id => `/api/v1/datasets/${id}`;
const colors = ["#1765cc", "#c65a19", "#2f8f5b"];
const quality = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"];
const STATUS_LABEL = {
  complete: "已完成", incomplete: "不完整", corrupt: "损坏", pending: "待定",
  recording: "录制中", succeeded: "已成功", failed: "失败", queued: "排队中", running: "执行中",
  cancelling: "取消中", cancelled: "已取消", retry_wait: "等待重试",
};
const TOOL_LABEL = {
  statistics: "统计", fft: "FFT", stft: "STFT", compare: "对比", correlation: "相关",
  transient: "瞬态", transform: "处理", workflow: "工作流", report: "报告", import: "导入", export: "导出",
};
const METRIC_LABEL = {
  mean: "均值", median: "中位数", minimum: "最小值", maximum: "最大值", peak: "峰值",
  peak_to_peak: "峰峰值", rms: "均方根", variance: "方差", standard_deviation: "标准差",
  skewness: "偏度", kurtosis_excess: "超额峰度", crest_factor: "峰值因数",
  total_samples: "总样本", valid_samples: "有效样本", excluded_samples: "排除样本",
  dominant_frequency_hz: "主频", dominant_amplitude: "主频幅值", thd_ratio: "总谐波失真",
  snr_db: "信噪比", sinad_db: "SINAD", noise_rms: "噪声 RMS", frequency_resolution_hz: "频率间隔",
  true_resolution_hz: "真实分辨率", enbw_hz: "等效噪声带宽", total_psd_power: "总功率",
  pearson_r: "皮尔逊相关", spearman_rho: "斯皮尔曼相关", mean_error: "平均误差", rmse: "均方根误差",
  max_abs_error: "最大绝对误差", best_lag_samples: "最佳滞后（样本）", best_lag_s: "最佳滞后",
  best_value: "最佳相关值", zero_lag_value: "零滞后相关", rise_time_s: "上升时间",
  fall_time_s: "下降时间", overshoot_pct: "超调", peak_time_s: "峰值时间", settling_time_s: "调节时间",
  initial_value: "初值", final_value: "终值", step_size: "阶跃幅度", frame_count: "帧数",
  bin_count: "频点数", time_resolution_s: "时间分辨率", segment_count: "分段数",
};
const OPERATION_TEMPLATES = {
  abs: {}, square: {}, sqrt: {}, scale: {scale: 1, offset: 0},
  add: {}, subtract: {}, multiply: {}, divide: {},
  derivative: {order: 1}, integral: {initial: 0}, detrend: {mode: "linear"}, normalize: {mode: "zscore"},
  filter: {family: "iir", kind: "lowpass", cutoff_hz: 50, order: 4, direction: "zero_phase"},
  decimate: {factor: 4}, upsample: {factor: 2}, time_shift: {shift_ns: 0},
};
const BINARY = new Set(["add", "subtract", "multiply", "divide"]);

let token, project, inspection, comparison, channel, result;
let datasets = [], rowStart = 0, busy = false, generation = 0, rowRequest = 0, series = [];
let primaryPeriod = 1, axisLabel = index => String(index);
let importState = null;
let runs = [], waveformOffset = 0;
const listExpanded = {datasets: false, runs: false};
const LIST_LIMIT = 6, OVERVIEW_MAX = 65536, OVERVIEW_POINTS = 1024, SAMPLE_PAGE = 2048;
const IO_TOOLS = new Set(["import", "export"]);

const waveform = new Waveform($("analysis-waveform"), index => syncTime(index), index =>
  (index * primaryPeriod / 1e6).toFixed(2));
const compared = new Waveform($("comparison-waveform"), index => syncTime(index), index =>
  (index * primaryPeriod / 1e6).toFixed(2));
const amplitude = new Waveform($("amplitude-chart"), index => syncSeries(index), index => axisLabel(index));
const psd = new Waveform($("psd-chart"), index => syncSeries(index), index => axisLabel(index));

function syncTime(index) {
  for (const chart of [waveform, compared]) { chart.cursor = index; chart.draw(); }
  const relative = result && ["compare", "correlation", "transform"].includes(result.tool);
  const original = relative ? result.sources[0].first + index : index;
  if (inspection && original >= inspection.first && original < inspection.end) {
    loadRows(original).catch(error => notice(error.message));
  }
}
function syncSeries(index) {
  for (const chart of [amplitude, psd]) { chart.cursor = index; chart.draw(); }
  const bin = series[Math.max(0, Math.min(series.length - 1, Math.round(index)))];
  if (!bin) return;
  const columns = result?.metrics?.series_columns || [];
  text("cursor-readout", columns.map((name, i) => `${name}=${Array.isArray(bin[i]) ? "…" : number(bin[i])}`).join(" · "));
}
function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}
const text = (id, value) => { $(id).textContent = value; };
const notice = message => text("analysis-notice", message);
const unitLabel = unit => !unit ? "单位未知" : unit === "1" ? "无量纲" : unit;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const number = value => value === null || value === undefined ? "未定义"
  : typeof value !== "number" ? String(value)
  : Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value) : String(Number(value.toPrecision(6)));

async function request(path, {method = "GET", input, binary = false, headers: extra} = {}) {
  const headers = {...extra};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (input) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {method, headers, body: input ? JSON.stringify(input) : undefined});
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error?.message || `请求失败 (${response.status})`);
  }
  return binary ? response.arrayBuffer() : response.json();
}

async function command(operation) {
  if (busy) return;
  busy = true; setRunnable();
  try { notice(""); await operation(); }
  catch (error) { notice(error.message); }
  finally { busy = false; setRunnable(); }
}
function setRunnable() {
  $("run-analysis").disabled = busy || !inspection;
  $("run-workflow").disabled = busy || !inspection;
  $("rerun").disabled = busy || !result?.analysis_result_id;
}

function selection(title, detail, action, active = false, disabled = false) {
  const button = node("button", title, "selection");
  button.type = "button";
  button.append(node("small", detail));
  button.setAttribute("aria-current", active ? "true" : "false");
  button.disabled = disabled; button.onclick = action;
  return button;
}

function datasetTitle(item) {
  const short = item.label || item.dataset_id.slice(0, 8);
  if (item.source_type === "derived") return `派生 ${short}`;
  if (item.source_type === "import") return `导入 ${short}`;
  return `数据集 ${short}`;
}
function datasetDetail(item) {
  const status = STATUS_LABEL[item.status] || item.status;
  if (item.source_type === "derived") return `${status} · ${item.operation}`;
  if (item.source_type === "import" && item.original_filename) return `${status} · ${item.original_filename}`;
  return status;
}

async function refreshDatasets() {
  datasets = await request(`/api/v1/projects/${project.id}/datasets`);
  renderDatasets();
}
function limited(items, key, isActive) {
  const more = $(key === "datasets" ? "dataset-more" : "runs-more");
  more.hidden = items.length <= LIST_LIMIT;
  more.textContent = listExpanded[key] ? "收起" : `显示全部（共 ${items.length} 条）`;
  if (listExpanded[key] || items.length <= LIST_LIMIT) return items;
  const shown = items.slice(0, LIST_LIMIT);
  const active = items.find(isActive);
  return active && !shown.includes(active) ? [...shown, active] : shown;
}
function datasetMatches(item) {
  const kind = $("dataset-filter").value;
  const type = item.source_type === "import" || item.source_type === "derived" ? item.source_type : "recording";
  if (kind && kind !== type) return false;
  const query = $("dataset-search").value.trim().toLowerCase();
  if (!query) return true;
  return [datasetTitle(item), item.original_filename, item.operation, item.dataset_id]
    .some(value => value && value.toLowerCase().includes(query));
}
function renderDatasets() {
  const isActive = item => inspection?.dataset_id === item.dataset_id;
  const matched = datasets.filter(datasetMatches);
  $("dataset-list").replaceChildren(...limited(matched, "datasets", isActive).map(item => selection(
    datasetTitle(item), datasetDetail(item),
    () => command(() => openDataset(item.dataset_id)), isActive(item),
    item.status !== "complete",
  )));
  if (!datasets.length) text("dataset-list", "暂无数据集。请在监视器中录制，或导入 CSV/XLSX。");
  else if (!matched.length) text("dataset-list", "没有符合筛选条件的数据集。");
  const previous = $("compare-dataset").value;
  $("compare-dataset").replaceChildren(...datasets.filter(item => item.status === "complete").map(item => {
    const option = node("option", datasetTitle(item));
    option.value = item.dataset_id;
    return option;
  }));
  if (previous) $("compare-dataset").value = previous;
}
async function refreshRuns() {
  runs = await request(`/api/v1/projects/${project.id}/analysis-runs`);
  renderRuns();
}
function runMatches(row) {
  const kind = $("run-filter").value;
  const io = IO_TOOLS.has(row.tool);
  if (kind === "analysis" && io) return false;
  if (kind === "io") return io;
  if (kind && !["analysis", "io"].includes(kind)) return row.tool === kind;
  if ($("run-current").checked && inspection && !io) return (row.dataset_ids || []).includes(inspection.dataset_id);
  return true;
}
function runDetail(row) {
  const status = STATUS_LABEL[row.status] || row.status;
  const source = datasets.find(item => item.dataset_id === row.dataset_ids?.[0]);
  return source && !($("run-current").checked && inspection) ? `${status} · ${datasetTitle(source)}` : status;
}
function renderRuns() {
  const isActive = row => !!result && result.analysis_result_id === row.analysis_run_id;
  const matched = runs.filter(runMatches);
  $("runs").replaceChildren(...limited(matched, "runs", isActive).map(row => selection(
    `${TOOL_LABEL[row.tool] || row.tool.toUpperCase()} ${row.label || (row.analysis_run_id || row.task_id).slice(0, 8)}`,
    runDetail(row), () => command(() => openRun(row)),
    isActive(row), row.status !== "succeeded" || !row.artifact_id,
  )));
  if (!runs.length) text("runs", "暂无已保存分析");
  else if (!matched.length) {
    text("runs", $("run-current").checked && inspection ? "当前数据集还没有分析结果。" : "没有符合筛选条件的记录。");
  }
}
async function openRun(row) {
  const saved = await request(`/api/v1/artifacts/${row.artifact_id}/content`);
  if (row.tool === "import") {
    if (!saved.dataset_id) throw new Error("该导入未生成数据集（时间轴不兼容），仅保留为导入资产");
    await refreshDatasets();
    await openDataset(saved.dataset_id);
    return;
  }
  if (row.tool === "export") {
    download(new Blob([saved.csv_utf8], {type: "text/csv"}), `servobuddy-${saved.meta?.dataset_id || row.task_id}.csv`);
    download(new Blob([JSON.stringify(saved.sidecar, null, 2)], {type: "application/json"}),
             `servobuddy-${saved.meta?.dataset_id || row.task_id}.sidecar.json`);
    return;
  }
  if (!saved.sources) throw new Error("该记录没有可显示的分析结果");
  await presentResult(saved);
}

async function waitForTask(taskId) {
  const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    const task = await request(`/api/v1/tasks/${taskId}`);
    if (task.status === "succeeded" || task.status === "failed" || task.status === "cancelled") return task;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error("任务未在时限内完成");
}
async function runTask(path, body) {
  const accepted = await request(path, {method: "POST", input: body, headers: {"Idempotency-Key": crypto.randomUUID()}});
  const task = await waitForTask(accepted.task_id);
  if (task.status !== "succeeded") {
    const code = task.error?.code ? `${task.error.code}: ` : "";
    throw new Error(`${code}${task.error?.message || "任务失败"}`);
  }
  return task;
}

function showInspection() {
  const item = inspection, counts = item.integrity;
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
  $("dataset-details").hidden = false;
  text("dataset-subtitle", `${datasetTitle({dataset_id: item.dataset_id, label: item.label, source_type: source.type})} · ${item.channels.length} 个通道`);
  $("analysis-channels").replaceChildren(...item.channels.map(c => selection(
    c.name, `${unitLabel(c.unit)} · ${c.dtype} · ${c.sample_count} 样本 · ` +
      `缺失 ${c.missing_count} / 饱和 ${c.saturated_count} / 解码错误 ${c.decode_error_count} / 时钟不确定 ${c.clock_uncertain_count}`,
    () => command(() => showChannel(c)), channel?.channel_id === c.channel_id,
  )));
}

async function openDataset(id, channelId) {
  inspection = await request(`${datasetPath(id)}/inspection`);
  renderDatasets();
  $("close-dataset").disabled = false;
  $("raw-panel").hidden = false;
  $("first").min = inspection.first;
  $("first").max = inspection.end - 1;
  $("first").value = inspection.first;
  $("count").value = Math.min(toolLimit(), inspection.end - inspection.first);
  fitNfft(Number($("count").value));
  $("compare-dataset").value = id;
  await updateComparison();
  await showChannel(inspection.channels.find(item => item.channel_id === channelId) || inspection.channels[0]);
  renderRuns();
  setRunnable();
}

async function updateComparison() {
  const id = $("compare-dataset").value;
  if (!id) return;
  comparison = id === inspection?.dataset_id ? inspection : await request(`${datasetPath(id)}/inspection`);
  $("compare-channel").replaceChildren(...comparison.channels.map(item => {
    const option = node("option", `${item.name} (${unitLabel(item.unit)})`);
    option.value = item.channel_id; return option;
  }));
  const sameName = comparison.channels.find(item => item.name === channel?.name);
  if (sameName) $("compare-channel").value = sameName.channel_id;
  $("compare-first").min = comparison.first;
  $("compare-first").max = comparison.end - 1;
  $("compare-first").value = comparison.first;
}

async function loadRows(first) {
  if (!inspection || !channel) return;
  const stamp = generation, requestId = ++rowRequest;
  first = Math.min(inspection.end - 1, Math.max(inspection.first, first));
  const count = Math.min(12, inspection.end - first);
  const buffer = await request(`${datasetPath(inspection.dataset_id)}/samples?from_sample_index=${first}&sample_count=${count}&channel_ids=${channel.channel_id}`, {binary: true});
  if (stamp !== generation || requestId !== rowRequest) return;
  const data = new DataView(buffer);
  rowStart = first;
  $("sample-rows").replaceChildren(...Array.from({length: count}, (_, i) => {
    const row = node("tr");
    const index = first + i;
    const time = (inspection.time_base.t0_ns + index * inspection.time_base.period_ns) / 1e6;
    for (const value of [index, number(time), number(data.getFloat32(i * 5, true)), quality[data.getUint8(i * 5 + 4)]]) {
      row.append(node("td", value));
    }
    return row;
  }));
  $("previous-rows").disabled = rowStart <= inspection.first;
  $("next-rows").disabled = rowStart + 12 >= inspection.end;
}

async function showChannel(nextChannel) {
  channel = nextChannel;
  generation++;
  clearResult();
  showInspection();
  await loadRows(Number($("first").value));
  await drawOverview();
}

function overviewWindow() {
  const total = inspection.end - inspection.first;
  if (total <= OVERVIEW_MAX) return {start: inspection.first, count: total};
  return {start: clamp(Number($("first").value), inspection.first, inspection.end - OVERVIEW_MAX), count: OVERVIEW_MAX};
}
async function drawOverview() {
  const stamp = generation;
  const {start, count} = overviewWindow();
  const pages = [];
  for (let offset = 0; offset < count; offset += SAMPLE_PAGE) pages.push(offset);
  const buffers = [];
  for (let i = 0; i < pages.length; i += 8) {
    buffers.push(...await Promise.all(pages.slice(i, i + 8).map(offset => request(
      `${datasetPath(inspection.dataset_id)}/samples?from_sample_index=${start + offset}` +
      `&sample_count=${Math.min(SAMPLE_PAGE, count - offset)}&channel_ids=${channel.channel_id}`, {binary: true}))));
  }
  if (stamp !== generation) return;
  // Client-side min/max envelope over the whole channel; gaps where a bucket holds non-VALID samples.
  const width = Math.max(1, Math.ceil(count / OVERVIEW_POINTS));
  const points = [];
  let index = start, low = Infinity, high = -Infinity, clean = true;
  for (const buffer of buffers) {
    const view = new DataView(buffer);
    for (let offset = 0; offset < buffer.byteLength; offset += 5, index++) {
      if (view.getUint8(offset + 4) === 0) {
        const value = view.getFloat32(offset, true);
        low = Math.min(low, value); high = Math.max(high, value);
      } else clean = false;
      if ((index - start + 1) % width === 0 || index === start + count - 1) {
        const first = index - ((index - start) % width);
        points.push({sample_index: first, min: clean && low <= high ? low : null, max: clean && low <= high ? high : null});
        low = Infinity; high = -Infinity; clean = true;
      }
    }
  }
  const {t0_ns: t0, period_ns: period} = inspection.time_base;
  const frame = {
    first_sample_index: start, last_sample_index: start + count - 1,
    time_start_ns: t0 + start * period, time_end_ns: t0 + (start + count - 1) * period,
    decimation: {method: "min_max_envelope", source_samples: count, display_points: points.length},
  };
  primaryPeriod = period; waveformOffset = 0;
  waveform.cursor = null; waveform.fit();
  waveform.update(frame, [{color: colors[0], points}]);
  $("analysis-empty").hidden = true;
  text("waveform-title", `时域 · ${channel.name} (${unitLabel(channel.unit)})`);
  text("axes-note", count < inspection.end - inspection.first
    ? `样本时间 · ms · 显示 ${count} / ${inspection.end - inspection.first} 样本` : "样本时间 · ms · 全部样本");
  syncRange();
}

function toolLimit() {
  return $("tool").value === "fft" ? 8192 : 32768;
}
function fitNfft(count) {
  if ($("tool").value !== "fft" || $("spectral-method").value !== "periodogram") return;
  const needed = Math.min(8192, 2 ** Math.ceil(Math.log2(Math.max(16, count))));
  if (Number($("nfft").value) < needed) $("nfft").value = String(needed);
}
function setRange(first, count) {
  if (!inspection) return;
  first = clamp(Math.round(first), inspection.first, inspection.end - 1);
  count = clamp(Math.round(count), 1, Math.min(toolLimit(), inspection.end - first));
  $("first").value = first; $("count").value = count;
  fitNfft(count);
  syncRange();
}
function syncRange() {
  if (!inspection) { text("range-hint", "打开数据集后自动选择全部样本。"); return; }
  const first = Number($("first").value), count = Number($("count").value);
  if (!result) { waveform.highlight = {from: first, to: first + count - 1}; waveform.draw(); }
  const {t0_ns: t0, period_ns: period} = inspection.time_base;
  const seconds = index => `${number(Number(((t0 + index * period) / 1e9).toFixed(6)))} s`;
  const total = inspection.end - inspection.first;
  const capped = count === toolLimit() && count < inspection.end - first
    ? ` · 当前工具单次最多 ${toolLimit()} 样本` : "";
  text("range-hint", `${seconds(first)} – ${seconds(first + count - 1)} · ${count} / ${total} 样本${capped}`);
}
function applyRange(first, count) {
  if (!inspection) return;
  const before = overviewWindow().start;
  setRange(first, count);
  const pending = [loadRows(Number($("first").value))];
  if (!result && overviewWindow().start !== before) pending.push(drawOverview());
  Promise.all(pending).catch(error => notice(error.message));
}
async function resetRange(range) {
  if (result) await showChannel(channel);
  applyRange(...range);
}

function clearResult() {
  result = null; series = [];
  $("metrics").replaceChildren();
  for (const id of ["spectral", "comparison-chart", "stft-panel", "features", "open-derived"]) $(id).hidden = true;
  $("export").disabled = true;
  text("provenance", "尚未选择分析。");
  text("analysis-warning", "");
  text("cursor-readout", "");
  setRunnable();
}

function snapshot(item, channelId, first) {
  return {dataset_id: item.dataset_id, manifest_hash: item.manifest_hash, channel_id: channelId, first};
}
function qualityPolicy() {
  return $("quality-policy").value === "valid_saturated"
    ? {include_codes: [0, 2], exclude_codes: [1, 3, 4]}
    : {include_codes: [0], exclude_codes: [1, 2, 3, 4]};
}
function comparisonSelection() {
  if (!comparison) throw new Error("请选择对比数据集与通道");
  return snapshot(comparison, $("compare-channel").value, Number($("compare-first").value));
}
function parseBands(value) {
  if (!value.trim()) return undefined;
  return value.split(",").map(part => {
    const edges = part.trim().split("-").map(Number);
    if (edges.length !== 2 || edges.some(edge => !Number.isFinite(edge))) throw new Error(`频带格式错误：${part}`);
    return edges;
  });
}
function parseJson(id, label) {
  try { return JSON.parse($(id).value || "{}"); }
  catch { throw new Error(`${label} 不是合法 JSON`); }
}

function toolParameters(tool) {
  const body = {tool};
  if (tool === "statistics") body.variance_mode = $("variance-mode").value;
  if (tool === "fft") {
    Object.assign(body, {
      method: $("spectral-method").value, nfft: Number($("nfft").value), window: $("window-function").value,
      detrend: $("detrend").value, zero_pad: $("zero-pad").checked, peak_count: Number($("peak-count").value),
    });
    const bands = parseBands($("bands").value);
    if (bands) body.bands = bands;
    if (body.method === "welch") {
      body.segment_length = Number($("segment-length").value);
      body.overlap = Number($("overlap").value);
    }
  }
  if (tool === "stft") {
    Object.assign(body, {window: $("stft-window").value, segment_length: Number($("stft-segment").value),
                         hop: Number($("stft-hop").value), scaling: $("stft-scaling").value});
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
    Object.assign(body, {low_pct: Number($("low-pct").value), high_pct: Number($("high-pct").value),
                         settling_band_pct: Number($("settling-band").value)});
  }
  if (tool === "transform") {
    const operation = $("operation").value;
    Object.assign(body, {operation, parameters: parseJson("operation-parameters", "参数")});
    if ($("output-name").value.trim()) body.output_name = $("output-name").value.trim();
    if (BINARY.has(operation)) Object.assign(body, {comparison: comparisonSelection(), alignment: $("alignment").value});
  }
  return body;
}

async function analyze() {
  const tool = $("tool").value;
  const body = {
    ...toolParameters(tool), count: Number($("count").value), quality_policy: qualityPolicy(),
    input: snapshot(inspection, channel.channel_id, Number($("first").value)),
  };
  const task = await runTask(`/api/v1/projects/${project.id}/analysis-runs`, body);
  await presentArtifact(task.artifact_id);
}

async function runWorkflow() {
  const tool = $("tool").value;
  if (tool === "transform") throw new Error("工作流的最后一步需要选择分析工具（不能是信号处理）");
  const steps = parseJson("workflow-steps", "处理步骤");
  if (!Array.isArray(steps) || !steps.length) throw new Error("处理步骤必须是非空 JSON 数组");
  const analysis = toolParameters(tool);
  const body = {
    input: snapshot(inspection, channel.channel_id, Number($("first").value)),
    count: Number($("count").value), quality_policy: qualityPolicy(), steps, analysis,
  };
  const task = await runTask(`/api/v1/projects/${project.id}/analysis-workflows`, body);
  await refreshDatasets();
  await presentArtifact(task.artifact_id);
}

async function rerun() {
  const task = await runTask(`/api/v1/analysis-runs/${result.analysis_result_id}/rerun`, {});
  await refreshDatasets();
  await presentArtifact(task.artifact_id);
}

async function presentArtifact(artifactId) {
  const saved = await request(`/api/v1/artifacts/${artifactId}/content`);
  await presentResult(saved);
  await refreshRuns();
  if (saved.tool === "transform") await refreshDatasets();
}
async function presentResult(saved) {
  const source = saved.sources[0];
  if (inspection?.dataset_id !== source.dataset_id) await openDataset(source.dataset_id, source.channel_id);
  await showResult(saved);
}

async function readSeries(saved) {
  const bins = [];
  for (let offset = 0; offset < saved.series_count; offset += 512) {
    const page = await request(`${saved.series_ref}?offset=${offset}&count=512`);
    bins.push(...page.bins);
  }
  return bins;
}

function showWaveform(chart, preview, source, color, relative) {
  const offset = relative ? source.first : 0;
  const frame = {...preview.frame, first_sample_index: preview.frame.first_sample_index - offset,
                 last_sample_index: preview.frame.last_sample_index - offset};
  const lines = preview.channels.map(item => ({
    color, points: item.points.map(point => ({...point, sample_index: point.sample_index - offset})),
  }));
  if (chart === waveform) waveformOffset = offset;
  chart.highlight = null;
  chart.cursor = null; chart.fit(); chart.update(frame, lines);
}

function showSeries(chart, bins, column, color) {
  const width = Math.max(1, Math.ceil(bins.length / 512));
  const points = [];
  for (let offset = 0; offset < bins.length; offset += width) {
    const values = bins.slice(offset, offset + width).map(bin => bin[column]).filter(Number.isFinite);
    if (values.length) points.push({sample_index: offset, min: Math.min(...values), max: Math.max(...values)});
  }
  chart.cursor = null; chart.fit();
  chart.update({first_sample_index: 0, last_sample_index: Math.max(1, bins.length - 1),
                time_start_ns: 0, time_end_ns: 1,
                decimation: {source_samples: bins.length, display_points: points.length}},
               [{points, color}]);
}

function drawStft(frames, metrics) {
  const canvas = $("stft-canvas");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height || !frames.length) return;
  const scale = devicePixelRatio || 1;
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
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
  buffer.width = frames.length; buffer.height = bins;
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

function showFeatures(metrics) {
  const rows = [];
  for (const peak of metrics.peaks || []) {
    rows.push(["峰值", peak.frequency_hz, peak.amplitude, `突出度 ${number(peak.prominence)} · 半高宽 ${number(peak.width_hz)} Hz`]);
  }
  for (const item of metrics.harmonics || []) rows.push([`谐波 H${item.order}`, item.frequency_hz, item.amplitude, ""]);
  for (const band of metrics.bands || []) {
    rows.push([`频带 ${band.f_lo_hz}–${band.f_hi_hz} Hz`, null, band.rms, `功率 ${number(band.power)}`]);
  }
  $("feature-rows").replaceChildren(...rows.map(cells => {
    const row = node("tr");
    cells.forEach((value, index) => row.append(node("td", index === 0 || index === 3 ? value : number(value))));
    return row;
  }));
  $("features").hidden = !rows.length;
}

function renderMetrics(saved) {
  const preferred = [
    "mean", "median", "minimum", "maximum", "peak", "peak_to_peak", "rms",
    "variance", "standard_deviation", "skewness", "kurtosis_excess", "crest_factor",
    "total_samples", "valid_samples", "excluded_samples", "variance_mode",
  ];
  const timeDomainOnly = !["statistics"].includes(saved.tool);
  const entries = saved.metric_entries?.length
    ? saved.metric_entries.map(item => [item.name, item.value, item.unit])
    : timeDomainOnly ? [] : preferred.filter(key => key in saved.metrics)
      .map(key => [key, saved.metrics[key], saved.metric_units?.[key]]);
  for (const [key, value] of Object.entries(saved.metrics)) {
    if (value !== null && typeof value === "object") continue;
    if (timeDomainOnly && preferred.includes(key) && !["valid_samples", "excluded_samples"].includes(key)) continue;
    if (!entries.some(item => item[0] === key)) entries.push([key, value, saved.metric_units?.[key]]);
  }
  if (saved.metrics.output) {
    for (const [key, value] of Object.entries(saved.metrics.output)) {
      if (typeof value !== "object") entries.push([`output_${key}`, value, saved.metrics.derived?.unit]);
    }
  }
  $("metrics").replaceChildren(...entries.map(([key, value, unit]) => {
    const row = node("div");
    const label = node("dt");
    label.append(node("span", key.replaceAll("_", " ")));
    const chinese = METRIC_LABEL[key] || METRIC_LABEL[key.replace(/^output_/, "")];
    if (chinese) label.append(node("small", key.startsWith("output_") ? `输出${chinese}` : chinese));
    const suffix = unit && typeof value === "number" ? ` ${unit}` : "";
    row.append(label, node("dd", `${number(value)}${suffix}`));
    return row;
  }));
}

async function showResult(saved) {
  clearResult();
  result = saved;
  const firstSource = saved.sources[0];
  channel = inspection.channels.find(item => item.channel_id === firstSource.channel_id) || channel;
  $("first").value = firstSource.first;
  $("count").value = firstSource.count;
  syncRange();
  primaryPeriod = firstSource.time_base.period_ns;
  showInspection();
  await loadRows(firstSource.first);
  const paired = saved.sources.length > 1;
  const derivedPreview = saved.tool === "transform" ? saved.previews[saved.previews.length - 1] : null;
  showWaveform(waveform, saved.previews[0], firstSource, colors[0], paired || !!derivedPreview);
  text("waveform-title", `时域 · ${firstSource.channel_name} (${unitLabel(firstSource.unit)})`);
  text("axes-note", paired || derivedPreview ? "相对样本时间 · ms" : "样本时间 · ms");
  if (paired && saved.previews[1]) {
    const other = saved.sources[1];
    $("comparison-chart").hidden = false;
    text("comparison-title", `${other.channel_name} · ${datasetTitle(datasets.find(item => item.dataset_id === other.dataset_id) || other)} (${unitLabel(other.unit)})`);
    text("comparison-note", saved.parameters?.alignment === "time" ? "绝对时间对齐" : "相对样本时间");
    showWaveform(compared, saved.previews[1], other, colors[1], true);
  }
  if (derivedPreview && !paired) {
    const derived = saved.metrics.derived;
    $("comparison-chart").hidden = false;
    text("comparison-title", `派生 · ${derived.channel_name} (${derived.unit})`);
    text("comparison-note", derived.time_axis?.rule || "");
    primaryPeriod = firstSource.time_base.period_ns;
    showWaveform(compared, derivedPreview, {first: 0}, colors[2], false);
  }
  if (saved.metrics.derived) {
    $("open-derived").hidden = false;
    $("open-derived").onclick = () => command(async () => {
      await refreshDatasets();
      await openDataset(saved.metrics.derived.dataset_id);
    });
  }
  $("analysis-empty").hidden = true;
  renderMetrics(saved);
  const counts = saved.metrics.quality_counts;
  const qualityText = counts
    ? `质量计数 VALID ${counts["0"] || 0} / MISSING ${counts["1"] || 0} / SAT ${counts["2"] || 0} / DEC ${counts["3"] || 0} / CLK ${counts["4"] || 0}`
    : "";
  text("analysis-warning", [qualityText, ...saved.warnings, ...saved.limitations].filter(Boolean).join(" "));
  const versions = Object.entries(saved.dependency_versions || {}).map(([key, value]) => `${key} ${value}`).join(" · ");
  const provenance = [
    node("p", `结果 ${saved.analysis_result_id} · ${versions || saved.algorithm_version}`),
    ...saved.sources.map(item => node("p", `数据集 ${item.dataset_id} · ${item.channel_name} · 样本 ${item.first}–${item.first + item.count - 1} · SHA-256 ${item.manifest_hash}`)),
  ];
  if (saved.metrics.derived) {
    const derived = saved.metrics.derived;
    provenance.push(node("p", `派生数据集 ${derived.dataset_id} · ${derived.operation} · 单位规则 ${derived.unit_rule} · SHA-256 ${derived.manifest_hash}`));
  }
  for (const step of saved.workflow?.nodes || []) {
    const output = step.output ? ` → ${step.output.dataset_id.slice(0, 8)}` : "";
    provenance.push(node("p", `工作流节点 ${step.node} · ${step.operation || step.tool} · ${step.input.dataset_id.slice(0, 8)}${output} · ${step.version}`));
  }
  $("provenance").replaceChildren(...provenance);

  if (saved.bins || saved.series_ref) {
    series = saved.bins || await readSeries(saved);
    const metrics = saved.metrics;
    if (saved.tool === "stft") {
      $("stft-panel").hidden = false;
      requestAnimationFrame(() => drawStft(series, metrics));
    } else if (saved.tool === "fft") {
      const spacing = metrics.frequency_resolution_hz;
      axisLabel = index => `${(index * spacing).toPrecision(4)} Hz`;
      text("first-chart-title", "幅度谱");
      $("second-chart").hidden = false;
      $("second-column").value = "2";
      text("amplitude-unit", firstSource.unit || "单位未指定");
      $("spectral").hidden = false;
      showSeries(amplitude, series, 1, colors[0]);
      drawSecondChart();
      showFeatures(metrics);
    } else {
      axisLabel = index => `${series[Math.round(index)]?.[0] ?? ""} 样本`;
      text("first-chart-title", "相关函数（正滞后 = 第二信号滞后）");
      $("second-chart").hidden = true;
      text("amplitude-unit", saved.parameters?.normalization || "coefficient");
      $("spectral").hidden = false;
      showSeries(amplitude, series, 1, colors[0]);
    }
  }
  $("export").disabled = false;
  setRunnable();
}

function drawSecondChart() {
  const column = Number($("second-column").value);
  const unit = result?.sources[0].unit;
  const titles = {2: ["功率谱密度", unit ? `${unit}²/Hz` : "单位未指定"],
                  3: ["幅值谱密度", unit ? `${unit}/√Hz` : "单位未指定"],
                  4: ["相位", "rad（低于阈值的频点不显示）"]};
  text("second-title", titles[column][0]);
  text("psd-unit", titles[column][1]);
  showSeries(psd, series, column, colors[1]);
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = node("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateToolPanels() {
  const tool = $("tool").value;
  const show = {
    "statistics-settings": tool === "statistics", "fft-settings": tool === "fft",
    "stft-settings": tool === "stft", "correlation-settings": tool === "correlation",
    "lag-settings": tool === "correlation" || tool === "compare", "transient-settings": tool === "transient",
    "transform-settings": tool === "transform",
    "compare-settings": tool === "compare"
      || (tool === "correlation" && $("correlation-mode").value === "cross")
      || (tool === "transform" && BINARY.has($("operation").value)),
  };
  for (const [id, visible] of Object.entries(show)) $(id).hidden = !visible;
  $("welch-settings").hidden = $("spectral-method").value !== "welch";
  $("compare-xcorr-label").hidden = tool !== "compare";
  localStorage.setItem("servobuddy.analysis.tool", tool);
  if (inspection && !result) setRange(Number($("first").value), Number($("count").value));
}

// ---------------------------------------------------------------- import wizard

function safeFilename(name) {
  const base = name.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+/, "");
  return base || "import.csv";
}
async function uploadImport() {
  const file = $("import-file").files[0];
  if (!file) throw new Error("请先选择文件");
  if (file.size > 1_800_000) throw new Error("文件过大：当前导入上限约 1.8 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const base = `/api/v1/projects/${project.id}/imports/sources`;
  const source = await request(base, {method: "POST", input: {filename: safeFilename(file.name), content_base64: btoa(binary)}});
  const probed = await request(`${base}/${source.source_id}/probe`, {method: "POST", input: {}});
  const preview = await request(`${base}/${source.source_id}/preview`, {method: "POST", input: {}});
  importState = {base, source, probe: probed.probe, mapping: preview.mapping};
  const probe = probed.probe;
  text("import-probe", `${file.name} · ${probe.adapter_name} ${probe.adapter_version}` +
    (probe.delimiter ? ` · 分隔符 "${probe.delimiter === "\t" ? "Tab" : probe.delimiter}"` : "") +
    (probe.sheet_suggestion ? ` · 工作表 ${probe.sheet_suggestion}` : "") + ` · SHA-256 ${source.content_sha256.slice(0, 12)}…`);
  const columns = probe.suggested_columns || [];
  $("import-time-column").replaceChildren(...columns.map(column => {
    const option = node("option", `${column.index}: ${column.name}`); option.value = column.index; return option;
  }));
  $("import-time-column").value = preview.mapping.time_column;
  $("import-channels").replaceChildren(...columns.map(column => {
    const mapped = preview.mapping.channels.find(item => item.column === column.index);
    const row = node("div", undefined, "import-channel");
    row.dataset.column = column.index;
    const include = node("input"); include.type = "checkbox"; include.checked = !!mapped;
    include.setAttribute("aria-label", `导入列 ${column.name}`);
    const name = node("input"); name.value = mapped?.name || column.name; name.setAttribute("aria-label", `通道名 ${column.name}`);
    const unit = node("input"); unit.value = mapped?.unit || "1"; unit.setAttribute("aria-label", `单位 ${column.name}`);
    unit.placeholder = "单位";
    row.append(include, name, unit);
    return row;
  }));
  renderImportPreview(preview.preview_rows);
  text("import-report", "请确认时间列、通道名称与单位，然后点击“预览与校验”。");
  $("import-commit").disabled = true;
  $("import-mapping").hidden = false;
}
function importMapping() {
  const time = Number($("import-time-column").value);
  const channels = [...$("import-channels").children]
    .filter(row => Number(row.dataset.column) !== time && row.children[0].checked)
    .map(row => ({column: Number(row.dataset.column), name: row.children[1].value.trim(),
                  unit: row.children[2].value.trim() || "1", source_unit: row.children[2].value.trim() || "1"}));
  if (!channels.length) throw new Error("至少选择一个数据通道");
  return {...importState.mapping, time_column: time, time_unit: $("import-time-unit").value, channels};
}
function renderImportPreview(rows) {
  $("import-preview").replaceChildren(...(rows || []).slice(0, 8).map(cells => {
    const row = node("tr");
    for (const cell of cells) row.append(node("td", cell === null ? "" : String(cell)));
    return row;
  }));
}
async function validateImport() {
  const mapping = importMapping();
  const mapped = await request(`${importState.base}/${importState.source.source_id}/map`, {method: "POST", input: {mapping}});
  renderImportPreview(mapped.preview_rows);
  const report = await request(`${importState.base}/${importState.source.source_id}/validate`, {method: "POST", input: {mapping}});
  importState.validated = mapping;
  const timebase = report.timebase || {};
  const warnings = Object.entries(report.channel_warnings || {}).flatMap(([name, list]) => list.map(item => `${name}: ${item}`));
  const qualityText = Object.entries(report.quality_counts || {}).map(([name, counts]) =>
    `${name} 有效 ${counts.VALID} / 缺失 ${counts.MISSING} / 解码错误 ${counts.DECODE_ERROR}`);
  text("import-report", [
    `${report.sample_count} 行 · 时间轴 ${timebase.kind || ""}${timebase.period_ns ? ` · 周期 ${timebase.period_ns} ns` : ""}`,
    report.ok_for_dataset ? "可导入为数据集" : `不能生成数据集：${report.import_asset?.reason || "时间轴不兼容"}（可保留为导入资产）`,
    ...qualityText, ...warnings,
  ].join(" · "));
  $("import-commit").disabled = false;
}
async function commitImport() {
  const task = await runTask(`${importState.base}/${importState.source.source_id}/commit`, {mapping: importState.validated});
  const outcome = await request(`/api/v1/artifacts/${task.artifact_id}/content`);
  await refreshDatasets(); await refreshRuns();
  $("import-commit").disabled = true;
  if (!outcome.dataset_id) {
    text("import-report", "已保存为导入资产（时间轴不兼容，未生成可分析数据集）。");
    return;
  }
  text("import-report", `导入完成：数据集 ${outcome.dataset_id.slice(0, 8)}`);
  await openDataset(outcome.dataset_id);
}

// ---------------------------------------------------------------- wiring

for (const panel of document.querySelectorAll("details[data-persist]")) {
  const key = `servobuddy.layout.${panel.dataset.persist}`;
  const stored = localStorage.getItem(key);
  if (stored !== null) panel.open = stored === "1";
  panel.addEventListener("toggle", () => localStorage.setItem(key, panel.open ? "1" : "0"));
}
$("analysis-form").onsubmit = event => { event.preventDefault(); command(analyze); };
$("tool").onchange = updateToolPanels;
$("correlation-mode").onchange = updateToolPanels;
$("spectral-method").onchange = updateToolPanels;
$("operation").onchange = () => {
  $("operation-parameters").value = JSON.stringify(OPERATION_TEMPLATES[$("operation").value] || {}, null, 1);
  updateToolPanels();
};
$("second-column").onchange = () => { if (series.length) drawSecondChart(); };
$("compare-dataset").onchange = () => command(updateComparison);
$("reload").onclick = event => {
  event.preventDefault();
  command(async () => { await refreshDatasets(); await refreshRuns(); });
};
$("run-workflow").onclick = () => command(runWorkflow);
$("rerun").onclick = () => command(rerun);
$("import-file").onchange = () => { $("import-upload").disabled = !$("import-file").files.length; };
$("import-upload").onclick = () => command(uploadImport);
$("import-validate").onclick = () => command(validateImport);
$("import-commit").onclick = () => command(commitImport);
$("import-mapping").onchange = event => {
  if (event.target.closest(".import-channel") || event.target.id.startsWith("import-time")) $("import-commit").disabled = true;
};
$("analysis-fit").onclick = () => { waveform.fit(); compared.fit(); amplitude.fit(); psd.fit(); };
$("previous-rows").onclick = event => { event.preventDefault(); command(() => loadRows(rowStart - 12)); };
$("next-rows").onclick = event => { event.preventDefault(); command(() => loadRows(rowStart + 12)); };
$("first").onchange = () => applyRange(Number($("first").value), Number($("count").value));
$("count").onchange = () => applyRange(Number($("first").value), Number($("count").value));
$("range-all").onclick = () => command(() => resetRange([inspection.first, Infinity]));
$("range-view").onclick = () => command(() => {
  const {first, last} = waveform.bounds();
  const from = Math.ceil(first) + waveformOffset, to = Math.floor(last) + waveformOffset;
  return resetRange([from, to - from + 1]);
});
for (const id of ["dataset-filter", "dataset-search"]) $(id).oninput = () => { listExpanded.datasets = false; renderDatasets(); };
for (const id of ["run-filter", "run-current"]) {
  const key = `servobuddy.analysis.${id}`;
  const stored = localStorage.getItem(key);
  if (stored !== null) $(id)[id === "run-current" ? "checked" : "value"] = id === "run-current" ? stored === "1" : stored;
  $(id).onchange = () => {
    localStorage.setItem(key, id === "run-current" ? ($(id).checked ? "1" : "0") : $(id).value);
    listExpanded.runs = false; renderRuns();
  };
}
$("dataset-more").onclick = () => { listExpanded.datasets = !listExpanded.datasets; renderDatasets(); };
$("runs-more").onclick = () => { listExpanded.runs = !listExpanded.runs; renderRuns(); };
$("close-dataset").onclick = () => {
  generation++;
  inspection = null; channel = null; clearResult();
  waveform.update(null, []);
  for (const id of ["dataset-details", "raw-panel"]) $(id).hidden = true;
  $("close-dataset").disabled = true;
  setRunnable();
  $("analysis-empty").hidden = false;
  text("dataset-subtitle", "请选择已完成的录制");
  text("waveform-title", "时域");
  text("analysis-channels", "打开数据集后可查看通道。");
  waveform.highlight = null;
  syncRange();
  renderDatasets(); renderRuns();
};
$("export").onclick = () => {
  download(new Blob([JSON.stringify({...result, bins: series}, null, 2)], {type: "application/json"}),
           `servobuddy-${result.analysis_result_id}.json`);
};
addEventListener("resize", () => { if (result?.tool === "stft" && series.length) drawStft(series, result.metrics); });
addEventListener("pagehide", () => [waveform, compared, amplitude, psd].forEach(chart => chart.close()));
addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

async function boot() {
  const storedTool = localStorage.getItem("servobuddy.analysis.tool");
  if (storedTool && [...$("tool").options].some(option => option.value === storedTool)) $("tool").value = storedTool;
  $("operation-parameters").value = JSON.stringify(OPERATION_TEMPLATES[$("operation").value], null, 1);
  updateToolPanels();
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap_token = meta.content; meta.remove();
  ({token} = await request("/api/v1/session/exchange", {method: "POST", input: {bootstrap_token}}));
  [project] = await request("/api/v1/projects");
  text("project-name", project.name);
  await refreshDatasets(); await refreshRuns();
  text("service-status", "本地服务在线"); $("service-dot").classList.add("online");
  mountTaskCenter({getToken: () => token, request});
}
boot().catch(error => notice(error.message));
