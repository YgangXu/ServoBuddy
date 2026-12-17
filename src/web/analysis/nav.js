/** Left dock: dataset/channel tree and analysis history. */

import {command, request} from "./api.js";
import {state} from "./state.js";
import {
  $, LIST_LIMIT, IO_TOOLS, STATUS_LABEL, TOOL_LABEL, colorFor, datasetDetail, datasetTitle,
  node, selectionButton, text, unitLabel,
} from "./util.js";

let openDatasetHook = async () => {};
let openRunHook = async () => {};
let setPrimaryChannelHook = async () => {};
let redrawOverviewHook = async () => {};

export function bindNavHandlers({openDataset, openRun, setPrimaryChannel, redrawOverview}) {
  openDatasetHook = openDataset;
  openRunHook = openRun;
  setPrimaryChannelHook = setPrimaryChannel;
  redrawOverviewHook = redrawOverview;
}

export async function refreshDatasets() {
  state.datasets = await request(`/api/v1/projects/${state.project.id}/datasets`);
  renderDatasets();
}

export async function refreshRuns() {
  state.runs = await request(`/api/v1/projects/${state.project.id}/analysis-runs`);
  renderRuns();
}

function limited(items, key, isActive) {
  const more = $(key === "datasets" ? "dataset-more" : "runs-more");
  more.hidden = items.length <= LIST_LIMIT;
  more.textContent = state.listExpanded[key] ? "收起" : `显示全部（共 ${items.length} 条）`;
  if (state.listExpanded[key] || items.length <= LIST_LIMIT) return items;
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

export function renderDatasets() {
  const isActive = item => state.inspection?.dataset_id === item.dataset_id;
  const matched = state.datasets.filter(datasetMatches);
  const list = $("dataset-list");
  list.replaceChildren();
  if (!state.datasets.length) {
    text("dataset-list", "暂无数据集。请在监视器中录制，或导入 CSV/XLSX。");
  } else if (!matched.length) {
    text("dataset-list", "没有符合筛选条件的数据集。");
  } else {
    for (const item of limited(matched, "datasets", isActive)) {
      list.append(renderDatasetNode(item, isActive(item)));
    }
  }
  const previous = $("compare-dataset").value;
  $("compare-dataset").replaceChildren(...state.datasets.filter(item => item.status === "complete").map(item => {
    const option = node("option", datasetTitle(item));
    option.value = item.dataset_id;
    return option;
  }));
  if (previous) $("compare-dataset").value = previous;
}

function renderDatasetNode(item, open) {
  const block = node("div", undefined, "tree-node");
  const head = selectionButton(
    datasetTitle(item), datasetDetail(item),
    () => command(() => openDatasetHook(item.dataset_id)),
    open, item.status !== "complete",
  );
  block.append(head);
  if (open && state.inspection) {
    const channels = node("div", undefined, "channel-tree");
    channels.id = "analysis-channels";
    for (const channel of state.inspection.channels) {
      channels.append(renderChannelRow(channel));
    }
    block.append(channels);
  }
  return block;
}

function ensureChannelColor(channelId, index) {
  if (!state.channelColors.has(channelId)) {
    state.channelColors.set(channelId, colorFor(index));
  }
  return state.channelColors.get(channelId);
}

function renderChannelRow(channel) {
  const index = state.inspection.channels.indexOf(channel);
  const color = ensureChannelColor(channel.channel_id, index);
  const checked = state.selectedIds.has(channel.channel_id);
  const primary = state.channel?.channel_id === channel.channel_id;
  const row = node("div", undefined, "channel-row");
  row.setAttribute("aria-current", primary ? "true" : "false");

  const toggle = node("input");
  toggle.type = "checkbox";
  toggle.checked = checked;
  toggle.setAttribute("aria-label", `显示 ${channel.name}`);
  toggle.addEventListener("click", event => event.stopPropagation());
  toggle.addEventListener("change", () => command(async () => {
    if (toggle.checked) state.selectedIds.add(channel.channel_id);
    else {
      if (state.selectedIds.size <= 1) {
        toggle.checked = true;
        return;
      }
      state.selectedIds.delete(channel.channel_id);
      if (state.channel?.channel_id === channel.channel_id) {
        const nextId = [...state.selectedIds][0];
        const next = state.inspection.channels.find(item => item.channel_id === nextId);
        await setPrimaryChannelHook(next);
        return;
      }
    }
    await redrawOverviewHook();
    renderDatasets();
  }));

  const swatch = node("span", undefined, "swatch");
  swatch.style.setProperty("--channel", color);
  const title = node("button", channel.name, "channel-name selection");
  title.type = "button";
  title.setAttribute("aria-current", primary ? "true" : "false");
  title.append(node("small",
    `${unitLabel(channel.unit)} · ${channel.dtype} · ${channel.sample_count} 样本 · ` +
    `缺失 ${channel.missing_count} / 饱和 ${channel.saturated_count} / 解码错误 ${channel.decode_error_count} / 时钟不确定 ${channel.clock_uncertain_count}`));
  title.onclick = () => command(async () => {
    state.selectedIds.add(channel.channel_id);
    await setPrimaryChannelHook(channel);
  });

  row.append(toggle, swatch, title);
  return row;
}

/** Re-render channel rows when the open dataset's selection changes without rebuilding the whole list. */
export function renderChannels() {
  renderDatasets();
}

function runMatches(row) {
  const kind = $("run-filter").value;
  const io = IO_TOOLS.has(row.tool);
  if (kind === "analysis" && io) return false;
  if (kind === "io") return io;
  if (kind && !["analysis", "io"].includes(kind)) return row.tool === kind;
  if ($("run-current").checked && state.inspection && !io) {
    return (row.dataset_ids || []).includes(state.inspection.dataset_id);
  }
  return true;
}

function runDetail(row) {
  const status = STATUS_LABEL[row.status] || row.status;
  const source = state.datasets.find(item => item.dataset_id === row.dataset_ids?.[0]);
  return source && !($("run-current").checked && state.inspection)
    ? `${status} · ${datasetTitle(source)}` : status;
}

export function renderRuns() {
  const isActive = row => !!state.result && state.result.analysis_result_id === row.analysis_run_id;
  const matched = state.runs.filter(runMatches);
  $("runs").replaceChildren(...limited(matched, "runs", isActive).map(row => selectionButton(
    `${TOOL_LABEL[row.tool] || row.tool.toUpperCase()} ${row.label || (row.analysis_run_id || row.task_id).slice(0, 8)}`,
    runDetail(row),
    () => command(() => openRunHook(row)),
    isActive(row),
    row.status !== "succeeded" || !row.artifact_id,
  )));
  if (!state.runs.length) text("runs", "暂无已保存分析");
  else if (!matched.length) {
    text("runs", $("run-current").checked && state.inspection
      ? "当前数据集还没有分析结果。" : "没有符合筛选条件的记录。");
  }
}

export function mountNavFilters() {
  for (const id of ["dataset-filter", "dataset-search"]) {
    $(id).oninput = () => {
      state.listExpanded.datasets = false;
      renderDatasets();
    };
  }
  for (const id of ["run-filter", "run-current"]) {
    const key = `servobuddy.analysis.${id}`;
    const stored = localStorage.getItem(key);
    if (stored !== null) {
      $(id)[id === "run-current" ? "checked" : "value"] = id === "run-current" ? stored === "1" : stored;
    }
    $(id).onchange = () => {
      localStorage.setItem(key, id === "run-current" ? ($(id).checked ? "1" : "0") : $(id).value);
      state.listExpanded.runs = false;
      renderRuns();
    };
  }
  $("dataset-more").onclick = () => {
    state.listExpanded.datasets = !state.listExpanded.datasets;
    renderDatasets();
  };
  $("runs-more").onclick = () => {
    state.listExpanded.runs = !state.listExpanded.runs;
    renderRuns();
  };
}
