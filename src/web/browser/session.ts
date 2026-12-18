/** In-browser project, import, and analysis. Data stays in this tab. */

import {
  aliasTimeUnit,
  isIndexName,
  isNumeric,
  isTimeName,
  layoutTable,
  parseCsv,
  splitNameUnit,
  suggestRegion,
  tableFromGrid,
  timeColumnIndex,
  type CsvTable,
} from "./csv";
import type {BrowserSignal} from "./engine";
import {browserMonitor} from "./monitor";

const PROJECT_ID = "browser";

function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface ChannelData {
  channel_id: string;
  name: string;
  unit: string;
  values: Float64Array;
}

interface DatasetRecord {
  dataset_id: string;
  label: string;
  created_at: string;
  rate_hz: number;
  t0_seconds: number;
  channels: ChannelData[];
  source: Record<string, unknown>;
  filename?: string;
}

interface SourceRecord {
  source_id: string;
  filename: string;
  text: string;
  table: CsvTable;
}

interface TaskRecord {
  task_id: string;
  status: string;
  artifact_id?: string;
  error?: {code: string; message: string};
}

const sources = new Map<string, SourceRecord>();
const datasets = new Map<string, DatasetRecord>();
const artifacts = new Map<string, Record<string, unknown>>();
const tasks = new Map<string, TaskRecord>();
const runs: Array<Record<string, unknown>> = [];

const PRESENTATION: Record<string, string> = {
  fft: "fft",
  stft: "stft",
  response: "response",
  bode: "response",
  derived: "transform",
  waveform: "correlation",
  metrics: "statistics",
  histogram: "statistics",
};

export async function browserApi(
  path: string,
  options: {method?: string; body?: unknown} = {},
): Promise<unknown> {
  const url = new URL(path, "http://browser.local");
  const method = options.method || "GET";
  const body = (options.body || {}) as Record<string, unknown>;
  const monitor = browserMonitor(method, url.pathname);
  if (monitor.handled) return monitor.value;
  if (method === "GET" && url.pathname === "/api/v1/projects") {
    return [{id: PROJECT_ID, name: "浏览器项目"}];
  }
  if (method === "GET" && url.pathname === `/api/v1/projects/${PROJECT_ID}/datasets`) {
    return [...datasets.values()].map(summaryOf);
  }
  if (method === "GET" && url.pathname === `/api/v1/projects/${PROJECT_ID}/analysis-runs`) {
    return runs;
  }
  const task = url.pathname.match(/^\/api\/v1\/tasks\/([^/]+)$/);
  if (method === "GET" && task) {
    const found = tasks.get(task[1]);
    if (!found) throw new Error("任务不存在");
    return found;
  }
  const artifact = url.pathname.match(/^\/api\/v1\/artifacts\/([^/]+)\/content$/);
  if (method === "GET" && artifact) {
    const found = artifacts.get(artifact[1]);
    if (!found) throw new Error("结果不存在");
    return found;
  }
  const inspection = url.pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/inspection$/);
  if (method === "GET" && inspection) return inspect(inspection[1]);
  const dataset = url.pathname.match(/^\/api\/v1\/datasets\/([^/]+)$/);
  if (method === "DELETE" && dataset) {
    datasets.delete(dataset[1]);
    return {dataset_id: dataset[1], status: "discarded"};
  }
  if (method === "POST" && url.pathname === `/api/v1/projects/${PROJECT_ID}/imports/sources`) {
    return await registerSource(body);
  }
  const sourcePath = url.pathname.match(/^\/api\/v1\/projects\/[^/]+\/imports\/sources\/([^/]+)\/(probe|preview|map|validate|commit)$/);
  if (method === "POST" && sourcePath) {
    return sourceAction(sourcePath[1], sourcePath[2], body);
  }
  if (method === "POST" && url.pathname === `/api/v1/projects/${PROJECT_ID}/analysis-runs`) {
    return accept(await analyze(body));
  }
  const rerun = url.pathname.match(/^\/api\/v1\/analysis-runs\/([^/]+)\/rerun$/);
  if (method === "POST" && rerun) {
    const previous = artifacts.get(rerun[1]);
    const request = previous?.request as Record<string, unknown> | undefined;
    if (!request) throw new Error("没有可重跑的结果");
    return accept(await analyze(request));
  }
  throw new Error("浏览器页面还不能做这一步");
}

export function browserSampleBytes(
  datasetId: string,
  channelId: string,
  fromSampleIndex: number,
  sampleCount: number,
): ArrayBuffer {
  const dataset = datasets.get(datasetId);
  const channel = dataset?.channels.find(item => item.channel_id === channelId);
  if (!dataset || !channel) throw new Error("通道不存在");
  const buffer = new ArrayBuffer(sampleCount * 5);
  const view = new DataView(buffer);
  for (let index = 0; index < sampleCount; index += 1) {
    const value = channel.values[fromSampleIndex + index];
    const finite = value !== undefined && Number.isFinite(value);
    view.setFloat32(index * 5, finite ? value : 0, true);
    view.setUint8(index * 5 + 4, finite ? 0 : 3);
  }
  return buffer;
}

function summaryOf(dataset: DatasetRecord) {
  const derived = dataset.source.type === "derived";
  return {
    dataset_id: dataset.dataset_id,
    status: "complete",
    label: dataset.label,
    source_type: derived ? "derived" : "raw",
    operation: derived ? String((dataset.source.derivation as {operation?: string} | undefined)?.operation || "") : undefined,
    original_filename: dataset.filename,
    created_at: dataset.created_at,
    finalized_at: dataset.created_at,
  };
}

function inspect(datasetId: string) {
  const dataset = requiredDataset(datasetId);
  const period = Math.max(1, Math.round(1e9 / dataset.rate_hz));
  return {
    dataset_id: dataset.dataset_id,
    manifest_hash: hash(dataset.dataset_id),
    label: dataset.label,
    channels: dataset.channels.map(channel => ({
      channel_id: channel.channel_id,
      name: channel.name,
      unit: channel.unit,
    })),
    first: 0,
    end: dataset.channels[0]?.values.length || 0,
    rate_hz: dataset.rate_hz,
    source: dataset.source,
    time_base: {t0_ns: Math.round(dataset.t0_seconds * 1e9), period_ns: period, clock_domain: "import"},
  };
}

async function registerSource(body: Record<string, unknown>) {
  const encoded = String(body.content_base64 || "");
  const filename = String(body.filename || "import.csv");
  const bytes = decodeBase64Bytes(encoded);
  let text = "";
  let table: CsvTable;
  if (/\.(xlsx|mat)$/i.test(filename)) {
    const {decodeImportGrid} = await import("./engine");
    const grid = await decodeImportGrid(filename, bytes);
    table = tableFromGrid(grid);
    text = filename;
  } else {
    text = new TextDecoder().decode(bytes);
    table = parseCsv(text);
  }
  const source_id = newId();
  sources.set(source_id, {source_id, filename, text, table});
  return {source_id, content_sha256: hash(text || filename), filename};
}

function sourceAction(sourceId: string, action: string, body: Record<string, unknown>) {
  const source = sources.get(sourceId);
  if (!source) throw new Error("导入文件不存在");
  const requested = (body.mapping && typeof body.mapping === "object")
    ? body.mapping as Record<string, unknown>
    : null;
  let mapping: Record<string, unknown> = requested || defaultMapping(source.table);
  if (action === "probe") {
    return {probe: probe(source)};
  }
  if (action === "preview") {
    if (mapping.redetect_region) mapping = redetectMapping(source.table, mapping);
    const laid = layoutTable(source.table, mapping);
    return {
      mapping,
      preview_rows: laid.rows.slice(0, 32),
      grid_preview: laid.grid.slice(0, 16),
      columns: columnSpecs(laid),
    };
  }
  if (action === "map") {
    const laid = layoutTable(source.table, mapping);
    return {preview_rows: laid.rows.slice(0, 8)};
  }
  if (action === "validate") {
    return validate(source.table, mapping);
  }
  const check = validate(source.table, mapping);
  if (!check.ok_for_dataset) throw new Error("时间轴仍不可用，无法生成数据集");
  const effective = {...mapping, ...(check.mapping_override || {})};
  const dataset = commitDataset(source, effective, check);
  const artifact_id = newId();
  artifacts.set(artifact_id, {dataset_id: dataset.dataset_id, status: "complete"});
  return accept({artifact_id});
}

function probe(source: SourceRecord) {
  const specs = columnSpecs(source.table);
  return {
    adapter_name: /\.mat$/i.test(source.filename) ? "mat" : (/\.xlsx$/i.test(source.filename) ? "xlsx" : "csv"),
    adapter_version: "browser-1",
    delimiter: source.table.delimiter,
    has_header_suggestion: source.table.headerRow !== null,
    header_row_suggestion: source.table.headerRow,
    data_start_suggestion: source.table.dataStart,
    suggested_columns: specs,
  };
}

function columnSpecs(table: CsvTable) {
  const width = Math.max(table.headers?.length || 0, table.rows[0]?.length || 0, table.grid[0]?.length || 0);
  return Array.from({length: width}, (_, index) => {
    const raw = table.headers?.[index]?.trim() || `col_${index}`;
    const split = table.headers ? splitNameUnit(raw) : {name: raw, unit: "1"};
    return {index, name: raw, channel_name: split.name || raw, unit: split.unit || "1"};
  });
}

function defaultMapping(table: CsvTable) {
  const specs = columnSpecs(table);
  const timeColumn = timeColumnIndex(table.headers, specs.length);
  const timeSpec = specs[timeColumn];
  const hinted = timeSpec && isTimeName(timeSpec.name) ? aliasTimeUnit(timeSpec.unit) : null;
  const channels = [];
  for (const spec of specs) {
    if (spec.index === timeColumn || isIndexName(spec.name)) continue;
    channels.push({
      column: spec.index,
      name: spec.channel_name,
      unit: spec.unit || "1",
      source_unit: spec.unit || "1",
    });
  }
  return {
    header_row: table.headerRow,
    data_start_row: table.dataStart,
    orientation: "columns",
    delimiter: table.delimiter,
    time_column: timeColumn,
    time_unit: hinted || "s",
    time_axis_mode: "column",
    auto_declared_rate: true,
    channels,
  };
}

function redetectMapping(table: CsvTable, mapping: Record<string, unknown>) {
  const orientation = String(mapping.orientation || "columns");
  const grid = orientation === "rows" ? transposeGrid(table.grid) : table.grid.map(row => [...row]);
  const region = suggestRegion(grid);
  const synthetic: CsvTable = {
    delimiter: table.delimiter,
    grid,
    headerRow: region.headerRow,
    dataStart: region.dataStart,
    headers: region.headerRow === null ? null : (grid[region.headerRow] || []).map(cell => cell.trim()),
    rows: grid.slice(region.dataStart),
  };
  return {
    ...defaultMapping(synthetic),
    orientation,
    delimiter: table.delimiter,
  };
}

function transposeGrid(grid: string[][]): string[][] {
  const width = Math.max(0, ...grid.map(row => row.length), 0);
  if (!width || !grid.length) return [];
  return Array.from({length: width}, (_, column) => grid.map(row => row[column] ?? ""));
}

function validate(table: CsvTable, mapping: Record<string, unknown>) {
  const laid = layoutTable(table, mapping);
  const noTime = mapping.time_column === null || mapping.time_column === -1;
  const timeColumn = noTime ? null : Number(mapping.time_column ?? 0);
  const times = timeColumn === null
    ? []
    : columnNumbers(laid, timeColumn).map(value => scaleTime(value, String(mapping.time_unit || "s")));
  const finiteTimes = times.filter((value): value is number => value !== null);
  const channels = (mapping.channels as Array<Record<string, unknown>> | undefined) || [];
  let rate = Number(mapping.sample_rate_hz);
  let uniform = false;
  if (!noTime && finiteTimes.length >= 2) {
    const step = medianDiff(finiteTimes);
    const spread = finiteTimes.slice(1).map((value, index) => Math.abs(value - finiteTimes[index] - step));
    uniform = step > 0 && Math.max(...spread) / step < 1e-3;
    if (uniform) rate = 1 / step;
  }
  const declared = Number(mapping.sample_rate_hz);
  const auto = mapping.auto_declared_rate !== false && !noTime;
  if (!Number.isFinite(rate) || rate <= 0) {
    if (Number.isFinite(declared) && declared > 0) rate = declared;
    else if (auto && finiteTimes.length >= 2) {
      const step = medianDiff(finiteTimes);
      if (step > 0) rate = 1 / step;
    }
  }
  const sampleCount = laid.rows.length;
  const ok = channels.length > 0 && sampleCount >= 2 && Number.isFinite(rate) && rate > 0
    && (noTime ? mapping.time_axis_mode === "declared_rate" : true);
  const marked = ok && !uniform;
  return {
    sample_count: sampleCount,
    ok_for_dataset: ok,
    suggested_sample_rate_hz: Number.isFinite(rate) ? rate : undefined,
    sampling: !ok ? "non_uniform" : (uniform ? "uniform" : "non_uniform_marked"),
    mapping_override: marked ? {sample_rate_hz: rate, time_axis_mode: "declared_rate"} : undefined,
    timebase: ok
      ? {kind: uniform ? "uniform" : "declared_rate", source: uniform ? "column" : "declared_rate", rebuilt_from: marked ? "browser" : undefined}
      : {kind: "non_uniform", reason: noTime ? "missing_time_column" : "时间轴不可用"},
    import_asset: ok ? undefined : {reason: noTime ? "没有时间列时必须填写采样率" : "时间轴不可用"},
  };
}

function commitDataset(source: SourceRecord, mapping: Record<string, unknown>, check: {suggested_sample_rate_hz?: number}) {
  const table = layoutTable(source.table, mapping);
  const rate = Number(mapping.sample_rate_hz || check.suggested_sample_rate_hz);
  const noTime = mapping.time_column === null || mapping.time_column === -1;
  const timeColumn = noTime ? null : Number(mapping.time_column ?? 0);
  const times = timeColumn === null
    ? []
    : columnNumbers(table, timeColumn).map(value => scaleTime(value, String(mapping.time_unit || "s")));
  const t0 = times.find((value): value is number => value !== null) ?? 0;
  const channels = ((mapping.channels as Array<Record<string, unknown>>) || []).map(channel => {
    const numbers = columnNumbers(table, Number(channel.column));
    return {
      channel_id: newId(),
      name: String(channel.name || "signal"),
      unit: String(channel.unit || "1"),
      values: Float64Array.from(numbers, value => value ?? Number.NaN),
    };
  });
  const dataset: DatasetRecord = {
    dataset_id: newId(),
    label: source.filename.replace(/\.csv$/i, "") || "导入数据",
    created_at: new Date().toISOString(),
    rate_hz: rate,
    t0_seconds: Number.isFinite(t0) ? t0 : 0,
    channels,
    filename: source.filename,
    source: {type: "raw"},
  };
  datasets.set(dataset.dataset_id, dataset);
  return dataset;
}

async function analyze(body: Record<string, unknown>) {
  if (body.tool !== "v15") throw new Error("这个工具在浏览器页面里还不能运行");
  const input = body.input as {dataset_id: string; channel_id: string; first?: number} | undefined;
  if (!input) throw new Error("没有分析输入");
  const dataset = requiredDataset(input.dataset_id);
  const first = Number(input.first || 0);
  const count = Number(body.count || dataset.channels[0].values.length);
  const wanted = new Set<string>([
    input.channel_id,
    ...((body.channel_ids as string[] | undefined) || []),
  ]);
  const comparison = body.comparison as {dataset_id?: string; channel_id?: string} | undefined;
  const signals: BrowserSignal[] = [];
  const primary = sliceChannel(dataset, input.channel_id, first, count);
  signals.push(primary.signal);
  if (comparison?.channel_id && comparison.channel_id !== input.channel_id) {
    const otherDataset = comparison.dataset_id ? requiredDataset(comparison.dataset_id) : dataset;
    signals.push(sliceChannel(otherDataset, comparison.channel_id, first, count).signal);
  }
  for (const channelId of wanted) {
    if (signals.some(signal => signal.signal_id === channelId)) continue;
    if (dataset.channels.some(channel => channel.channel_id === channelId)) {
      signals.push(sliceChannel(dataset, channelId, first, count).signal);
    }
  }
  const {runAlgorithm} = await import("./engine");
  const outcome = await runAlgorithm(
    String(body.algorithm || ""),
    signals,
    (body.parameters as Record<string, unknown>) || {},
  );
  if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`);
  return storeResult(body, dataset, input.channel_id, outcome.result);
}

function storeResult(
  request: Record<string, unknown>,
  dataset: DatasetRecord,
  channelId: string,
  result: Record<string, unknown>,
) {
  const resultId = newId();
  const presentation = String(result.presentation || "metrics");
  const parentIds = ((request.channel_ids as string[] | undefined) || [channelId]);
  const derivedMeta = ((result.derived as Array<Record<string, unknown>> | undefined) || []).map(item => (
    writeDerived(dataset, parentIds, String(request.algorithm || "derived"), item, (request.parameters as Record<string, unknown>) || {})
  ));
  const metrics = {...(result.metrics as Record<string, unknown> || {})};
  metrics.metric_entries = result.metric_entries || [];
  metrics.algorithm_id = result.algorithm_id;
  metrics.algorithm_version = result.algorithm_version;
  if (result.series_columns) metrics.series_columns = result.series_columns;
  if (result.series_units) metrics.series_units = result.series_units;
  if (derivedMeta[0]) metrics.derived = derivedMeta[0];
  const bins = (result.bins as unknown[] | null) || null;
  const summary = {
    analysis_result_id: resultId,
    analysis_run_id: resultId,
    tool: PRESENTATION[presentation] || "statistics",
    algorithm: result.algorithm_id,
    algorithm_version: result.algorithm_version,
    request,
    parameters: request.parameters || {},
    resolved_parameters: result.resolved || {},
    metrics,
    metric_entries: result.metric_entries || [],
    warnings: ((result.warnings as Array<{message?: string} | string> | undefined) || []).map(item => (
      typeof item === "string" ? item : item.message || ""
    )),
    tables: result.tables || [],
    sources: ((request.channel_ids as string[] | undefined) || [channelId]).map(id => ({
      dataset_id: dataset.dataset_id,
      channel_id: id,
      channel_name: dataset.channels.find(channel => channel.channel_id === id)?.name,
    })),
    series_ref: bins && bins.length ? `/api/v1/workbench/runs/${resultId}/series` : null,
    series_count: bins?.length || 0,
    bins,
  };
  artifacts.set(resultId, summary);
  runs.unshift({
    analysis_run_id: resultId,
    task_id: resultId,
    status: "succeeded",
    tool: summary.tool,
    artifact_id: resultId,
    created_at: new Date().toISOString(),
    dataset_ids: [dataset.dataset_id],
  });
  return {artifact_id: resultId, analysis_result_id: resultId};
}

function writeDerived(
  parent: DatasetRecord,
  channelIds: string[],
  algorithm: string,
  item: Record<string, unknown>,
  parameters: Record<string, unknown>,
) {
  const values = Float64Array.from((item.values as Array<number | null>) || [], value => (
    value === null || value === undefined ? Number.NaN : Number(value)
  ));
  const rate = Number(item.sample_rate_hz || parent.rate_hz);
  const channel = {
    channel_id: newId(),
    name: String(item.name || `${algorithm}`),
    unit: String(item.unit || "1"),
    values,
  };
  const dataset: DatasetRecord = {
    dataset_id: newId(),
    label: channel.name,
    created_at: new Date().toISOString(),
    rate_hz: rate,
    t0_seconds: Number(item.t0_seconds || parent.t0_seconds),
    channels: [channel],
    source: {
      type: "derived",
      derivation: {
        operation: algorithm,
        parameters,
        source_refs: channelIds.map(id => ({
          dataset_id: parent.dataset_id,
          channel_id: id,
          channel_name: parent.channels.find(channel => channel.channel_id === id)?.name,
        })),
      },
    },
  };
  datasets.set(dataset.dataset_id, dataset);
  return {
    dataset_id: dataset.dataset_id,
    channel_id: channel.channel_id,
    channel_name: channel.name,
    unit: channel.unit,
    sample_count: values.length,
  };
}

function sliceChannel(dataset: DatasetRecord, channelId: string, first: number, count: number) {
  const channel = dataset.channels.find(item => item.channel_id === channelId);
  if (!channel) throw new Error("通道不存在");
  const end = Math.min(channel.values.length, first + count);
  const values: Array<number | null> = [];
  for (let index = first; index < end; index += 1) {
    const value = channel.values[index];
    values.push(Number.isFinite(value) ? value : null);
  }
  return {
    signal: {
      values,
      sample_rate_hz: dataset.rate_hz,
      t0_seconds: dataset.t0_seconds + first / dataset.rate_hz,
      unit: channel.unit,
      name: channel.name,
      signal_id: channel.channel_id,
    } satisfies BrowserSignal,
  };
}

function requiredDataset(datasetId: string): DatasetRecord {
  const dataset = datasets.get(datasetId);
  if (!dataset) throw new Error("数据集不存在");
  return dataset;
}

function accept(result: {artifact_id: string}) {
  const task_id = newId();
  tasks.set(task_id, {task_id, status: "succeeded", artifact_id: result.artifact_id});
  return {task_id};
}

function columnNumbers(table: CsvTable, column: number): Array<number | null> {
  return table.rows.map(row => {
    const text = row[column]?.trim() ?? "";
    if (!text || !isNumeric(text)) return null;
    return Number(text);
  });
}

function scaleTime(value: number | null, unit: string): number | null {
  if (value === null) return null;
  const key = aliasTimeUnit(unit) || unit;
  if (key === "ms") return value / 1e3;
  if (key === "us") return value / 1e6;
  if (key === "ns") return value / 1e9;
  return value;
}

function medianDiff(values: number[]): number {
  const steps = values.slice(1).map((value, index) => value - values[index]).filter(step => step > 0);
  steps.sort((left, right) => left - right);
  if (!steps.length) return 0;
  return steps[Math.floor(steps.length / 2)];
}

function decodeBase64Bytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function hash(text: string): string {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return (value >>> 0).toString(16).padStart(8, "0");
}
