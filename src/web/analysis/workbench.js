/** Analysis workbench session orchestration and event wiring. */

import {mountTaskCenter} from "/task-center.js";
import {bindRunnable, command, request, runTask} from "./api.js";
import {
  bindOverviewChange, bindRowLoader, closeCharts, compared, drawStft, fitAll, overview, waveform,
} from "./charts.js";
import {bindImportHandlers, mountImportDialog} from "./import.js";
import {mountLayout, showBottomTab} from "./layout.js";
import {
  bindNavHandlers, mountNavFilters, refreshDatasets, refreshRuns, renderDatasets, renderRuns,
} from "./nav.js";
import {overviewWindow, setRange, syncRange, toolLimit} from "./range.js";
import {
  bindOpenRun, bindResultHandlers, clearResult, drawSecondChart, presentArtifact, presentResult,
  renderDatasetDetails,
} from "./results.js";
import {state} from "./state.js";
import {
  mountCommandBar, parseJson, qualityPolicy, snapshot, toolParameters, updateToolPanels,
} from "./tools.js";
import {
  $, OPERATION_TEMPLATES, OVERVIEW_POINTS, QUALITY, SAMPLE_PAGE, colorFor, datasetPath, datasetTitle,
  download, notice, number, node, text, unitLabel,
} from "./util.js";

function setRunnable() {
  $("run-analysis").disabled = state.busy || !state.inspection;
  $("run-workflow").disabled = state.busy || !state.inspection;
  $("cmd-run").disabled = state.busy || !state.inspection;
  $("rerun").disabled = state.busy || !state.result?.analysis_result_id;
}

function showInspection() {
  renderDatasetDetails();
  text("dataset-subtitle",
    `${datasetTitle({
      dataset_id: state.inspection.dataset_id,
      label: state.inspection.label,
      source_type: state.inspection.source?.type,
    })} · ${state.inspection.channels.length} 个通道`);
  renderDatasets();
}

async function loadRows(first) {
  if (!state.inspection || !state.channel) return;
  const stamp = state.generation;
  const requestId = ++state.rowRequest;
  first = Math.min(state.inspection.end - 1, Math.max(state.inspection.first, first));
  const count = Math.min(12, state.inspection.end - first);
  const buffer = await request(
    `${datasetPath(state.inspection.dataset_id)}/samples?from_sample_index=${first}` +
    `&sample_count=${count}&channel_ids=${state.channel.channel_id}`,
    {binary: true},
  );
  if (stamp !== state.generation || requestId !== state.rowRequest) return;
  const data = new DataView(buffer);
  state.rowStart = first;
  const color = state.channelColors.get(state.channel.channel_id) || colorFor(0);
  $("sample-rows").replaceChildren(...Array.from({length: count}, (_, i) => {
    const row = node("tr");
    const index = first + i;
    const time = (state.inspection.time_base.t0_ns + index * state.inspection.time_base.period_ns) / 1e6;
    const valueCell = node("td", number(data.getFloat32(i * 5, true)));
    valueCell.style.color = color;
    for (const value of [index, number(time)]) row.append(node("td", value));
    row.append(valueCell, node("td", QUALITY[data.getUint8(i * 5 + 4)]));
    return row;
  }));
  $("previous-rows").disabled = state.rowStart <= state.inspection.first;
  $("next-rows").disabled = state.rowStart + 12 >= state.inspection.end;
}

async function fetchEnvelope(datasetId, channelId, start, count, stamp) {
  const pages = [];
  for (let offset = 0; offset < count; offset += SAMPLE_PAGE) pages.push(offset);
  const buffers = [];
  for (let i = 0; i < pages.length; i += 8) {
    buffers.push(...await Promise.all(pages.slice(i, i + 8).map(offset => request(
      `${datasetPath(datasetId)}/samples?from_sample_index=${start + offset}` +
      `&sample_count=${Math.min(SAMPLE_PAGE, count - offset)}&channel_ids=${channelId}`,
      {binary: true},
    ))));
  }
  if (stamp !== state.generation) return null;
  const width = Math.max(1, Math.ceil(count / OVERVIEW_POINTS));
  const points = [];
  let index = start, low = Infinity, high = -Infinity, clean = true;
  for (const buffer of buffers) {
    const view = new DataView(buffer);
    for (let offset = 0; offset < buffer.byteLength; offset += 5, index++) {
      if (view.getUint8(offset + 4) === 0) {
        const value = view.getFloat32(offset, true);
        low = Math.min(low, value);
        high = Math.max(high, value);
      } else clean = false;
      if ((index - start + 1) % width === 0 || index === start + count - 1) {
        const first = index - ((index - start) % width);
        points.push({
          sample_index: first,
          min: clean && low <= high ? low : null,
          max: clean && low <= high ? high : null,
        });
        low = Infinity;
        high = -Infinity;
        clean = true;
      }
    }
  }
  return points;
}

async function drawOverview() {
  if (!state.inspection || !state.channel) return;
  const stamp = state.generation;
  const {start, count} = overviewWindow();
  const channels = state.inspection.channels.filter(item => state.selectedIds.has(item.channel_id));
  const drawn = channels.length ? channels : [state.channel];
  const series = [];
  for (const channel of drawn) {
    const index = state.inspection.channels.indexOf(channel);
    const color = state.channelColors.get(channel.channel_id) || colorFor(index);
    state.channelColors.set(channel.channel_id, color);
    const points = await fetchEnvelope(state.inspection.dataset_id, channel.channel_id, start, count, stamp);
    if (!points) return;
    series.push({color, points, name: channel.name});
  }
  if (stamp !== state.generation) return;
  const {t0_ns: t0, period_ns: period} = state.inspection.time_base;
  const frame = {
    first_sample_index: start,
    last_sample_index: start + count - 1,
    time_start_ns: t0 + start * period,
    time_end_ns: t0 + (start + count - 1) * period,
    decimation: {method: "min_max_envelope", source_samples: count, display_points: series[0]?.points.length || 0},
  };
  state.primaryPeriod = period;
  state.waveformOffset = 0;
  waveform.cursor = null;
  waveform.fit();
  waveform.update(frame, series);
  overview.update(frame, series, {
    from: Number($("first").value),
    to: Number($("first").value) + Number($("count").value) - 1,
  });
  $("analysis-empty").hidden = true;
  const names = drawn.map(item => item.name).join(" + ");
  text("waveform-title", `时域 · ${names}`);
  text("axes-note", count < state.inspection.end - state.inspection.first
    ? `样本时间 · ms · 显示 ${count} / ${state.inspection.end - state.inspection.first} 样本`
    : "样本时间 · ms · 全部样本");
  syncRange();
}

function frameFor(item, start, count, pointsLength) {
  const {t0_ns: t0, period_ns: period} = item.time_base;
  return {
    first_sample_index: start,
    last_sample_index: start + count - 1,
    time_start_ns: t0 + start * period,
    time_end_ns: t0 + (start + count - 1) * period,
    decimation: {method: "min_max_envelope", source_samples: count, display_points: pointsLength},
  };
}

/** When a derived dataset is opened: row 1 = parent/original, row 2 = derived. */
async function showDerivedPair(derivedChannel) {
  const derivation = state.inspection.source?.derivation;
  const ref = derivation?.source_refs?.[0];
  state.channel = derivedChannel;
  state.selectedIds = new Set([derivedChannel.channel_id]);
  state.generation++;
  clearResult();
  showInspection();
  await loadRows(state.inspection.first);
  if (!ref) {
    await drawOverview();
    return;
  }
  const stamp = state.generation;
  const parent = await request(`${datasetPath(ref.dataset_id)}/inspection`);
  const parentChannel = parent.channels.find(item => item.channel_id === ref.channel_id) || parent.channels[0];
  const parentStart = parent.first;
  const parentCount = Math.min(65536, parent.end - parent.first);
  const derivedStart = state.inspection.first;
  const derivedCount = Math.min(65536, state.inspection.end - state.inspection.first);
  const [parentPoints, derivedPoints] = await Promise.all([
    fetchEnvelope(parent.dataset_id, parentChannel.channel_id, parentStart, parentCount, stamp),
    fetchEnvelope(state.inspection.dataset_id, derivedChannel.channel_id, derivedStart, derivedCount, stamp),
  ]);
  if (stamp !== state.generation || !parentPoints || !derivedPoints) return;
  const parentFrame = frameFor(parent, parentStart, parentCount, parentPoints.length);
  const derivedFrame = frameFor(state.inspection, derivedStart, derivedCount, derivedPoints.length);
  state.primaryPeriod = parent.time_base.period_ns;
  state.waveformOffset = 0;
  waveform.cursor = null;
  waveform.fit();
  waveform.update(parentFrame, [{color: colorFor(0), points: parentPoints}]);
  overview.update(parentFrame, [{color: colorFor(0), points: parentPoints}], null);
  compared.cursor = null;
  compared.fit();
  compared.update(derivedFrame, [{color: colorFor(2), points: derivedPoints}]);
  $("comparison-chart").hidden = false;
  $("analysis-empty").hidden = true;
  const op = derivation.operation || "派生";
  text("waveform-title", `原始 · ${parentChannel.name} (${unitLabel(parentChannel.unit)})`);
  text("axes-note", "样本时间 · ms · 上排=来源，下排=当前派生");
  text("comparison-title", `派生 · ${op} · ${derivedChannel.name} (${unitLabel(derivedChannel.unit)})`);
  text("comparison-note", "正在查看派生数据集；此时分析作用于该派生");
  $("first").min = state.inspection.first;
  $("first").max = state.inspection.end - 1;
  $("first").value = state.inspection.first;
  $("count").value = Math.min(toolLimit(), state.inspection.end - state.inspection.first);
  syncRange();
}

async function showChannel(nextChannel) {
  const derived = state.inspection?.source?.type === "derived";
  state.channel = nextChannel;
  state.selectedIds.add(nextChannel.channel_id);
  if (derived) {
    await showDerivedPair(nextChannel);
    return;
  }
  state.generation++;
  clearResult();
  showInspection();
  await loadRows(Number($("first").value));
  await drawOverview();
}

async function updateComparison() {
  const id = $("compare-dataset").value;
  if (!id) return;
  state.comparison = id === state.inspection?.dataset_id
    ? state.inspection
    : await request(`${datasetPath(id)}/inspection`);
  $("compare-channel").replaceChildren(...state.comparison.channels.map(item => {
    const option = node("option", `${item.name} (${unitLabel(item.unit)})`);
    option.value = item.channel_id;
    return option;
  }));
  const sameName = state.comparison.channels.find(item => item.name === state.channel?.name);
  if (sameName) $("compare-channel").value = sameName.channel_id;
  $("compare-first").min = state.comparison.first;
  $("compare-first").max = state.comparison.end - 1;
  $("compare-first").value = state.comparison.first;
}

async function openDataset(id, channelId) {
  state.inspection = await request(`${datasetPath(id)}/inspection`);
  state.selectedIds = new Set();
  state.channelColors = new Map();
  state.inspection.channels.forEach((channel, index) => {
    state.channelColors.set(channel.channel_id, colorFor(index));
  });
  const primary = state.inspection.channels.find(item => item.channel_id === channelId)
    || state.inspection.channels[0];
  state.selectedIds.add(primary.channel_id);
  renderDatasets();
  $("close-dataset").disabled = false;
  $("raw-panel").hidden = false;
  $("dataset-info-panel").hidden = false;
  $("first").min = state.inspection.first;
  $("first").max = state.inspection.end - 1;
  $("first").value = state.inspection.first;
  $("count").value = Math.min(toolLimit(), state.inspection.end - state.inspection.first);
  $("compare-dataset").value = id;
  await updateComparison();
  if (state.inspection.source?.type === "derived") await showDerivedPair(primary);
  else await showChannel(primary);
  renderRuns();
  setRunnable();
  showBottomTab("info");
}

function applyRange(first, count) {
  if (!state.inspection) return;
  const before = overviewWindow().start;
  setRange(first, count);
  const pending = [loadRows(Number($("first").value))];
  if (!state.result && overviewWindow().start !== before) pending.push(drawOverview());
  Promise.all(pending).catch(error => notice(error.message));
}

async function resetRange(range) {
  if (state.result) await showChannel(state.channel);
  applyRange(...range);
}

async function analyze() {
  const tool = $("tool").value;
  const body = {
    ...toolParameters(tool),
    count: Number($("count").value),
    quality_policy: qualityPolicy(),
    input: snapshot(state.inspection, state.channel.channel_id, Number($("first").value)),
  };
  const task = await runTask(`/api/v1/projects/${state.project.id}/analysis-runs`, body);
  await presentArtifact(task.artifact_id);
}

async function runWorkflow() {
  const tool = $("tool").value;
  if (tool === "transform") throw new Error("工作流的最后一步需要选择分析工具（不能以派生运算结尾）");
  const steps = parseJson("workflow-steps", "派生步骤");
  if (!Array.isArray(steps) || !steps.length) throw new Error("派生步骤必须是非空 JSON 数组");
  const analysis = toolParameters(tool);
  const body = {
    input: snapshot(state.inspection, state.channel.channel_id, Number($("first").value)),
    count: Number($("count").value),
    quality_policy: qualityPolicy(),
    steps,
    analysis,
  };
  const task = await runTask(`/api/v1/projects/${state.project.id}/analysis-workflows`, body);
  await refreshDatasets();
  await presentArtifact(task.artifact_id);
}

async function rerun() {
  const task = await runTask(`/api/v1/analysis-runs/${state.result.analysis_result_id}/rerun`, {});
  await refreshDatasets();
  await presentArtifact(task.artifact_id);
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
    download(new Blob([saved.csv_utf8], {type: "text/csv"}),
      `servobuddy-${saved.meta?.dataset_id || row.task_id}.csv`);
    download(new Blob([JSON.stringify(saved.sidecar, null, 2)], {type: "application/json"}),
      `servobuddy-${saved.meta?.dataset_id || row.task_id}.sidecar.json`);
    return;
  }
  if (!saved.sources) throw new Error("该记录没有可显示的分析结果");
  await presentResult(saved);
}

function closeDataset() {
  state.generation++;
  state.inspection = null;
  state.channel = null;
  state.selectedIds = new Set();
  clearResult();
  waveform.update(null, []);
  overview.update(null, [], null);
  for (const id of ["raw-panel", "dataset-info-panel"]) $(id).hidden = true;
  $("dataset-details").replaceChildren();
  $("close-dataset").disabled = true;
  setRunnable();
  $("analysis-empty").hidden = false;
  text("dataset-subtitle", "请选择已完成的录制或导入数据");
  text("waveform-title", "时域");
  waveform.highlight = null;
  syncRange();
  renderDatasets();
  renderRuns();
}

function wireEvents() {
  bindRunnable(setRunnable);
  bindRowLoader(index => loadRows(index).catch(error => notice(error.message)));
  bindOverviewChange((first, count) => command(() => resetRange([first, count])));
  bindNavHandlers({
    openDataset,
    openRun,
    setPrimaryChannel: showChannel,
    redrawOverview: drawOverview,
  });
  bindResultHandlers({
    openDataset,
    showInspection,
    loadRows,
    setRunnable,
  });
  bindOpenRun(openRun);
  bindImportHandlers({openDataset});

  mountLayout();
  mountCommandBar();
  mountNavFilters();
  mountImportDialog();

  $("analysis-form").onsubmit = event => {
    event.preventDefault();
    command(analyze);
  };
  $("cmd-run").onclick = () => command(analyze);
  $("tool").onchange = updateToolPanels;
  $("correlation-mode").onchange = updateToolPanels;
  $("spectral-method").onchange = updateToolPanels;
  $("operation").onchange = () => {
    $("operation-parameters").value = JSON.stringify(OPERATION_TEMPLATES[$("operation").value] || {}, null, 1);
    updateToolPanels();
  };
  $("second-column").onchange = () => {
    if (state.series.length) drawSecondChart();
  };
  $("compare-dataset").onchange = () => command(updateComparison);
  $("reload").onclick = event => {
    event.preventDefault();
    command(async () => {
      await refreshDatasets();
      await refreshRuns();
    });
  };
  $("cmd-reload").onclick = () => $("reload").click();
  $("run-workflow").onclick = () => command(runWorkflow);
  $("rerun").onclick = () => command(rerun);
  $("analysis-fit").onclick = () => fitAll();
  $("cmd-fit").onclick = () => fitAll();
  $("previous-rows").onclick = event => {
    event.preventDefault();
    command(() => loadRows(state.rowStart - 12));
  };
  $("next-rows").onclick = event => {
    event.preventDefault();
    command(() => loadRows(state.rowStart + 12));
  };
  $("first").onchange = () => applyRange(Number($("first").value), Number($("count").value));
  $("count").onchange = () => applyRange(Number($("first").value), Number($("count").value));
  $("range-all").onclick = () => command(() => resetRange([state.inspection.first, Infinity]));
  $("range-view").onclick = () => command(() => {
    const {first, last} = waveform.bounds();
    const from = Math.ceil(first) + state.waveformOffset;
    const to = Math.floor(last) + state.waveformOffset;
    return resetRange([from, to - from + 1]);
  });
  $("close-dataset").onclick = closeDataset;
  $("export").onclick = () => {
    download(
      new Blob([JSON.stringify({...state.result, bins: state.series}, null, 2)], {type: "application/json"}),
      `servobuddy-${state.result.analysis_result_id}.json`,
    );
  };
  $("cmd-export").onclick = () => {
    if (!$("export").disabled) $("export").click();
  };
  addEventListener("resize", () => {
    if (state.result?.tool === "stft" && state.series.length) {
      drawStft(state.series, state.result.metrics);
    }
  });
  addEventListener("pagehide", () => closeCharts());
  addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });
}

export async function boot() {
  wireEvents();
  const storedTool = localStorage.getItem("servobuddy.analysis.tool");
  if (storedTool && [...$("tool").options].some(option => option.value === storedTool)) {
    $("tool").value = storedTool;
  }
  $("operation-parameters").value = JSON.stringify(OPERATION_TEMPLATES[$("operation").value], null, 1);
  updateToolPanels();
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap_token = meta.content;
  meta.remove();
  ({token: state.token} = await request("/api/v1/session/exchange", {
    method: "POST", input: {bootstrap_token},
  }));
  [state.project] = await request("/api/v1/projects");
  text("project-name", state.project.name);
  await refreshDatasets();
  await refreshRuns();
  text("service-status", "本地服务在线");
  $("service-dot").classList.add("online");
  mountTaskCenter({getToken: () => state.token, request});
}
