/** Import wizard dialog (CSV / TXT / XLSX). */

import {command, request, runTask} from "./api.js";
import {refreshDatasets, refreshRuns} from "./nav.js";
import {state} from "./state.js";
import {$, node, notice, text} from "./util.js";

let openDatasetHook = async () => {};

export function bindImportHandlers({openDataset}) {
  openDatasetHook = openDataset;
}

function safeFilename(name) {
  const base = name.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+/, "");
  return base || "import.csv";
}

export function openImportDialog() {
  $("import-dialog").showModal();
}

export function closeImportDialog() {
  if ($("import-dialog").open) $("import-dialog").close();
}

async function uploadImport() {
  const file = $("import-file").files[0];
  if (!file) throw new Error("请先选择文件");
  if (file.size > 1_800_000) throw new Error("文件过大：当前导入上限约 1.8 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const base = `/api/v1/projects/${state.project.id}/imports/sources`;
  const source = await request(base, {
    method: "POST",
    input: {filename: safeFilename(file.name), content_base64: btoa(binary)},
  });
  const probed = await request(`${base}/${source.source_id}/probe`, {method: "POST", input: {}});
  const preview = await request(`${base}/${source.source_id}/preview`, {method: "POST", input: {}});
  state.importState = {base, source, probe: probed.probe, mapping: preview.mapping};
  const probe = probed.probe;
  text("import-probe", `${file.name} · ${probe.adapter_name} ${probe.adapter_version}` +
    (probe.delimiter ? ` · 分隔符 "${probe.delimiter === "\t" ? "Tab" : probe.delimiter}"` : "") +
    (probe.sheet_suggestion ? ` · 工作表 ${probe.sheet_suggestion}` : "") +
    ` · SHA-256 ${source.content_sha256.slice(0, 12)}…`);
  const columns = probe.suggested_columns || [];
  $("import-time-column").replaceChildren(...columns.map(column => {
    const option = node("option", `${column.index}: ${column.name}`);
    option.value = column.index;
    return option;
  }));
  $("import-time-column").value = preview.mapping.time_column;
  $("import-channels").replaceChildren(...columns.map(column => {
    const mapped = preview.mapping.channels.find(item => item.column === column.index);
    const row = node("div", undefined, "import-channel");
    row.dataset.column = column.index;
    const include = node("input");
    include.type = "checkbox";
    include.checked = !!mapped;
    include.setAttribute("aria-label", `导入列 ${column.name}`);
    const name = node("input");
    name.value = mapped?.name || column.name;
    name.setAttribute("aria-label", `通道名 ${column.name}`);
    const unit = node("input");
    unit.value = mapped?.unit || "1";
    unit.setAttribute("aria-label", `单位 ${column.name}`);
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
    .map(row => ({
      column: Number(row.dataset.column),
      name: row.children[1].value.trim(),
      unit: row.children[2].value.trim() || "1",
      source_unit: row.children[2].value.trim() || "1",
    }));
  if (!channels.length) throw new Error("至少选择一个数据通道");
  return {...state.importState.mapping, time_column: time, time_unit: $("import-time-unit").value, channels};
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
  const mapped = await request(
    `${state.importState.base}/${state.importState.source.source_id}/map`,
    {method: "POST", input: {mapping}},
  );
  renderImportPreview(mapped.preview_rows);
  const report = await request(
    `${state.importState.base}/${state.importState.source.source_id}/validate`,
    {method: "POST", input: {mapping}},
  );
  state.importState.validated = mapping;
  const timebase = report.timebase || {};
  const warnings = Object.entries(report.channel_warnings || {})
    .flatMap(([name, list]) => list.map(item => `${name}: ${item}`));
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
  const task = await runTask(
    `${state.importState.base}/${state.importState.source.source_id}/commit`,
    {mapping: state.importState.validated},
  );
  const outcome = await request(`/api/v1/artifacts/${task.artifact_id}/content`);
  await refreshDatasets();
  await refreshRuns();
  $("import-commit").disabled = true;
  if (!outcome.dataset_id) {
    text("import-report", "已保存为导入资产（时间轴不兼容，未生成可分析数据集）。");
    return;
  }
  const message = `导入完成：数据集 ${outcome.dataset_id.slice(0, 8)}`;
  text("import-report", message);
  await openDatasetHook(outcome.dataset_id);
  closeImportDialog();
  // Surface success outside the closed dialog for operators and E2E.
  notice(message);
}

export function mountImportDialog() {
  $("cmd-import").onclick = () => openImportDialog();
  $("import-dialog-close").onclick = () => closeImportDialog();
  $("import-file").onchange = () => {
    $("import-upload").disabled = !$("import-file").files.length;
  };
  $("import-upload").onclick = () => command(uploadImport);
  $("import-validate").onclick = () => command(validateImport);
  $("import-commit").onclick = () => command(commitImport);
  $("import-mapping").onchange = event => {
    if (event.target.closest(".import-channel") || event.target.id.startsWith("import-time")) {
      $("import-commit").disabled = true;
    }
  };
}
