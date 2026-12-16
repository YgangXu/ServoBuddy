import {Waveform} from "/waveform.js";

const $ = id => document.getElementById(id);
const datasetPath = id => `/api/v1/datasets/${id}`;
const colors = ["#1765cc", "#c65a19"];
const quality = ["有效", "缺失", "饱和", "解码错误", "时钟不确定"];
const STATUS_LABEL = {
  complete: "已完成", incomplete: "不完整", corrupt: "损坏", pending: "待定",
  recording: "录制中", succeeded: "已成功", failed: "失败", queued: "排队中", running: "执行中",
};
const TOOL_LABEL = {statistics: "统计", fft: "FFT", compare: "对比", report: "报告"};
let token, project, inspection, comparison, channel, result;
let datasets = [], rowStart = 0, busy = false, generation = 0, rowRequest = 0, fftBins = [];
let spacing = 1, primaryPeriod = 1;
const waveform = new Waveform($("analysis-waveform"), index => syncTime(index), index =>
  (index * primaryPeriod / 1e6).toFixed(2));
const compared = new Waveform($("comparison-waveform"), index => syncTime(index), index =>
  (index * primaryPeriod / 1e6).toFixed(2));
const amplitude = new Waveform($("amplitude-chart"), index => syncFrequency(index), index =>
  `${(index * spacing).toPrecision(4)} Hz`);
const psd = new Waveform($("psd-chart"), index => syncFrequency(index), index =>
  `${(index * spacing).toPrecision(4)} Hz`);

function syncTime(index) {
  for (const chart of [waveform, compared]) { chart.cursor = index; chart.draw(); }
  const original = result?.tool === "compare" ? result.sources[0].first + index : index;
  if (inspection && original >= inspection.first && original < inspection.end) {
    loadRows(original).catch(error => notice(error.message));
  }
}
function syncFrequency(index) {
  for (const chart of [amplitude, psd]) { chart.cursor = index; chart.draw(); }
}
function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
const text = (id, value) => { $(id).textContent = value; };
const notice = message => text("analysis-notice", message);
const number = value => value === null ? "未定义" : Number(value).toPrecision(6);

async function request(path, {method = "GET", input, binary = false, headers: extra} = {}) {
  const headers = {...extra};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (input) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {method, headers, body: input ? JSON.stringify(input) : undefined});
  if (!response.ok) {
    const problem = await response.json();
    throw new Error(problem.error?.message || "请求失败");
  }
  return binary ? response.arrayBuffer() : response.json();
}

async function command(operation) {
  if (busy) return;
  busy = true; $("run-analysis").disabled = true;
  try { notice(""); await operation(); }
  catch (error) { notice(error.message); }
  finally { busy = false; $("run-analysis").disabled = !inspection; }
}

function selection(title, detail, action, active = false, disabled = false) {
  const button = node("button", title, "selection");
  button.append(node("small", detail));
  button.setAttribute("aria-current", active ? "true" : "false");
  button.disabled = disabled; button.onclick = action;
  return button;
}

async function refreshDatasets() {
  datasets = await request(`/api/v1/projects/${project.id}/datasets`);
  renderDatasets();
}
function renderDatasets() {
  $("dataset-list").replaceChildren(...datasets.map(item => selection(
    `数据集 ${item.dataset_id.slice(0, 8)}`, STATUS_LABEL[item.status] || item.status,
    () => command(() => openDataset(item.dataset_id)), inspection?.dataset_id === item.dataset_id,
    item.status !== "complete",
  )));
  if (!datasets.length) text("dataset-list", "暂无录制。请先在监视器中录制数据集。");
  const previous = $("compare-dataset").value;
  $("compare-dataset").replaceChildren(...datasets.filter(item => item.status === "complete").map(item => {
    const option = node("option", `数据集 ${item.dataset_id.slice(0, 8)}`);
    option.value = item.dataset_id;
    return option;
  }));
  if (previous) $("compare-dataset").value = previous;
}
async function refreshRuns() {
  const rows = await request(`/api/v1/projects/${project.id}/analysis-runs`);
  $("runs").replaceChildren(...rows.map(row => selection(
    `${TOOL_LABEL[row.tool] || row.tool.toUpperCase()} ${row.analysis_run_id.slice(0, 8)}`,
    STATUS_LABEL[row.status] || row.status,
    () => command(async () => {
      const saved = await request(`/api/v1/artifacts/${row.artifact_id}/content`);
      if (inspection?.dataset_id !== saved.sources[0].dataset_id) {
        await openDataset(saved.sources[0].dataset_id, saved.sources[0].channel_id);
      }
      await showResult(saved);
    }), result?.analysis_result_id === row.analysis_run_id, row.status !== "succeeded",
  )));
  if (!rows.length) text("runs", "暂无已保存分析");
}

async function waitForTask(taskId) {
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    const task = await request(`/api/v1/tasks/${taskId}`);
    if (task.status === "succeeded" || task.status === "failed" || task.status === "cancelled") return task;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error("分析任务未在时限内完成");
}

function showInspection() {
  const item = inspection, qualityCounts = item.integrity;
  const detail = [
    ["完整性", "已校验完成"], ["采样率", `${item.rate_hz} Hz`],
    ["样本数", qualityCounts.total_sample_count], ["时长", `${(item.duration_ns / 1e9).toFixed(3)} s`],
    ["首/末样本", `${item.first} / ${item.end - 1}`],
    ["时间范围", `${(item.start_time_ns / 1e6).toFixed(3)} 至 ${(item.end_time_ns / 1e6).toFixed(3)} ms`],
    ["创建时间 UTC", item.created_at], ["完成时间 UTC", item.finalized_at],
    ["时钟", item.time_base.clock_domain], ["源侧缺失样本", qualityCounts.dropped_sample_count],
    ["同步", item.synchronization], ["来源", `${item.source.type} ${item.source.source_version}`],
  ];
  $("dataset-details").replaceChildren(...detail.map(([label, value]) => {
    const cell = node("div", undefined, "detail");
    cell.append(node("small", label), node("strong", value));
    return cell;
  }));
  $("dataset-details").hidden = false;
  text("dataset-subtitle", `数据集 ${item.dataset_id.slice(0, 8)} · ${item.channels.length} 个通道`);
  $("analysis-channels").replaceChildren(...item.channels.map(c => selection(
    c.name, `${c.unit || "单位未知"} · ${c.dtype} · ${c.sample_count} 样本 · ` +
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
  $("count").value = Math.min(256, inspection.end - inspection.first);
  $("compare-dataset").value = id;
  await updateComparison();
  await showChannel(inspection.channels.find(item => item.channel_id === channelId) || inspection.channels[0]);
}

async function updateComparison() {
  const id = $("compare-dataset").value;
  if (!id) return;
  comparison = id === inspection?.dataset_id ? inspection : await request(`${datasetPath(id)}/inspection`);
  $("compare-channel").replaceChildren(...comparison.channels.map(item => {
    const option = node("option", `${item.name} (${item.unit || "单位未知"})`);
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
    for (const value of [index, number(time), number(data.getFloat32(i * 5, true)), quality[data.getUint8(i * 5)]]) {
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
  const first = Number($("first").value);
  const frame = await request(`${datasetPath(inspection.dataset_id)}/display?first=${first}&count=${Math.min(2048, inspection.end - first)}`);
  const frames = await request(`/api/v1/monitor/buffers/${frame.values_ref}`);
  primaryPeriod = inspection.time_base.period_ns;
  waveform.cursor = null; waveform.fit();
  waveform.update(frame, frames.filter(item => item.channel_id === channel.channel_id)
    .map(item => ({...item, color: colors[0]})));
  $("analysis-empty").hidden = true;
  text("waveform-title", `时域 · ${channel.name} (${channel.unit || "单位未知"})`);
}

function clearResult() {
  result = null; fftBins = [];
  $("metrics").replaceChildren();
  $("spectral").hidden = true; $("comparison-chart").hidden = true;
  $("export").disabled = true;
  text("provenance", "尚未选择分析。");
  text("analysis-warning", "");
}

function snapshot(item, channelId, first) {
  return {dataset_id: item.dataset_id, manifest_hash: item.manifest_hash, channel_id: channelId, first};
}
function qualityPolicy() {
  return $("quality-policy").value === "valid_saturated"
    ? {include_codes: [0, 2], exclude_codes: [1, 3, 4]}
    : {include_codes: [0], exclude_codes: [1, 2, 3, 4]};
}

async function analyze() {
  const first = Number($("first").value), count = Number($("count").value), tool = $("tool").value;
  const input = {
    tool, count, quality_policy: qualityPolicy(),
    input: snapshot(inspection, channel.channel_id, first),
  };
  if (tool === "statistics") {
    input.variance_mode = $("variance-mode").value;
  } else if (tool === "fft") {
    Object.assign(input, {nfft: Number($("nfft").value), window: $("window-function").value,
                          remove_dc: $("remove-dc").checked});
  } else if (tool === "compare") {
    input.comparison = snapshot(comparison, $("compare-channel").value, Number($("compare-first").value));
  }
  const accepted = await request(`/api/v1/projects/${project.id}/analysis-runs`, {
    method: "POST", input, headers: {"Idempotency-Key": crypto.randomUUID()},
  });
  const task = await waitForTask(accepted.task_id);
  if (task.status !== "succeeded") throw new Error(task.error?.message || "分析失败");
  const saved = await request(`/api/v1/artifacts/${task.artifact_id}/content`);
  await showResult(saved);
  await refreshRuns();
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
  const series = preview.channels.map(item => ({
    color, points: item.points.map(point => ({...point, sample_index: point.sample_index - offset})),
  }));
  chart.cursor = null; chart.fit(); chart.update(frame, series);
}

function showSpectrum(chart, bins, column, color) {
  const width = Math.max(1, Math.ceil(bins.length / 512));
  const points = [];
  for (let offset = 0; offset < bins.length; offset += width) {
    const values = bins.slice(offset, offset + width).map(bin => bin[column]);
    points.push({sample_index: offset, min: Math.min(...values), max: Math.max(...values)});
  }
  chart.cursor = null; chart.fit();
  chart.update({first_sample_index: 0, last_sample_index: bins.length - 1,
                time_start_ns: 0, time_end_ns: 1,
                decimation: {source_samples: bins.length, display_points: points.length}},
               [{points, color}]);
}

async function showResult(saved) {
  clearResult();
  result = saved;
  const firstSource = saved.sources[0];
  channel = inspection.channels.find(item => item.channel_id === firstSource.channel_id);
  $("first").value = firstSource.first;
  $("count").value = firstSource.count;
  primaryPeriod = firstSource.time_base.period_ns;
  showInspection();
  await loadRows(firstSource.first);
  $("comparison-chart").hidden = saved.tool !== "compare";
  showWaveform(waveform, saved.previews[0], firstSource, colors[0], saved.tool === "compare");
  text("waveform-title", `时域 · ${firstSource.channel_name} (${firstSource.unit || "单位未知"})`);
  text("axes-note", saved.tool === "compare" ? "相对样本时间 · ms" : "样本时间 · ms");
  if (saved.tool === "compare") {
    const other = saved.sources[1];
    text("comparison-title", `${other.channel_name} · 数据集 ${other.dataset_id.slice(0, 8)} (${other.unit || "单位未知"})`);
    showWaveform(compared, saved.previews[1], other, colors[1], true);
  }
  $("analysis-empty").hidden = true;
  const preferred = [
    "mean", "median", "minimum", "maximum", "peak", "peak_to_peak", "rms",
    "variance", "standard_deviation", "skewness", "kurtosis_excess",
    "total_samples", "valid_samples", "excluded_samples", "variance_mode",
  ];
  const entries = saved.metric_entries?.length
    ? saved.metric_entries.map(item => [item.name, item.value, item.unit])
    : preferred
      .filter(key => key in saved.metrics)
      .map(key => [key, saved.metrics[key], saved.metric_units?.[key]]);
  for (const [key, value] of Object.entries(saved.metrics)) {
    if (preferred.includes(key) || typeof value === "object") continue;
    if (!entries.some(item => item[0] === key)) entries.push([key, value, saved.metric_units?.[key]]);
  }
  $("metrics").replaceChildren(...entries.map(([key, value, unit]) => {
    const row = node("div");
    const suffix = unit ? ` ${unit}` : "";
    row.append(
      node("dt", key.replaceAll("_", " ")),
      node("dd", `${typeof value === "string" ? value : number(value)}${suffix}`),
    );
    return row;
  }));
  const quality = saved.metrics.quality_counts
    ? `质量计数 VALID ${saved.metrics.quality_counts["0"] || 0} / MISSING ${saved.metrics.quality_counts["1"] || 0} / SAT ${saved.metrics.quality_counts["2"] || 0} / DEC ${saved.metrics.quality_counts["3"] || 0} / CLK ${saved.metrics.quality_counts["4"] || 0}`
    : "";
  const harmonics = saved.metrics.harmonics?.map(item => `H${item.order}: ${number(item.frequency_hz)} Hz`) || [];
  text("analysis-warning", [quality, ...saved.warnings, ...saved.limitations, ...harmonics].filter(Boolean).join(" "));
  $("provenance").replaceChildren(
    node("p", `结果 ${saved.analysis_result_id} · ${saved.algorithm_version} · ${saved.implementation_version || ""}`),
    ...saved.sources.map(item => node("p", `数据集 ${item.dataset_id} · ${item.channel_name} · 样本 ${item.first}–${item.first + item.count - 1} · SHA-256 ${item.manifest_hash}`)),
  );
  if (saved.bins || saved.series_ref) {
    fftBins = saved.bins || await readSeries(saved);
    spacing = saved.metrics.frequency_resolution_hz;
    text("amplitude-unit", firstSource.unit || "单位未指定");
    text("psd-unit", firstSource.unit ? `${firstSource.unit}²/Hz` : "单位未指定");
    $("spectral").hidden = false;
    showSpectrum(amplitude, fftBins, 1, colors[0]);
    showSpectrum(psd, fftBins, 2, colors[1]);
  }
  $("export").disabled = false;
}

$("analysis-form").onsubmit = event => { event.preventDefault(); command(analyze); };
$("tool").onchange = () => {
  $("statistics-settings").hidden = $("tool").value !== "statistics";
  $("fft-settings").hidden = $("tool").value !== "fft";
  $("compare-settings").hidden = $("tool").value !== "compare";
};
$("compare-dataset").onchange = () => command(updateComparison);
$("reload").onclick = () => command(async () => { await refreshDatasets(); await refreshRuns(); });
$("analysis-fit").onclick = () => { waveform.fit(); compared.fit(); };
$("previous-rows").onclick = () => command(() => loadRows(rowStart - 12));
$("next-rows").onclick = () => command(() => loadRows(rowStart + 12));
$("first").onchange = () => { if (inspection) command(() => showChannel(channel)); };
$("close-dataset").onclick = () => {
  generation++;
  inspection = null; channel = null; clearResult();
  waveform.update(null, []);
  for (const id of ["dataset-details", "raw-panel"]) $(id).hidden = true;
  $("close-dataset").disabled = true; $("run-analysis").disabled = true;
  $("analysis-empty").hidden = false;
  text("dataset-subtitle", "请选择已完成的录制");
  text("waveform-title", "时域");
  text("analysis-channels", "打开数据集后可查看通道。");
  renderDatasets();
};
$("export").onclick = () => {
  const file = new Blob([JSON.stringify({...result, bins: fftBins}, null, 2)], {type: "application/json"});
  const url = URL.createObjectURL(file);
  const link = node("a");
  link.href = url; link.download = `servobuddy-${result.analysis_result_id}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
addEventListener("pagehide", () => [waveform, compared, amplitude, psd].forEach(chart => chart.close()));
addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

async function boot() {
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap_token = meta.content; meta.remove();
  ({token} = await request("/api/v1/session/exchange", {method: "POST", input: {bootstrap_token}}));
  [project] = await request("/api/v1/projects");
  text("project-name", project.name);
  await refreshDatasets(); await refreshRuns();
  text("service-status", "本地服务在线"); $("service-dot").classList.add("online");
}
boot().catch(error => notice(error.message));
