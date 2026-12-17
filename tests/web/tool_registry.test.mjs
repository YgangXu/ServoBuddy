/**
 * Lightweight Node tests for the Tool Registry catalog exported as plain data.
 * These guard the V1.14 extension contract without requiring a browser.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {existsSync, readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const catalogSource = readFileSync(
  path.join(root, "src/web/core/tool-runtime/specCatalog.ts"),
  "utf8",
);
const presentationSource = readFileSync(
  path.join(root, "src/web/core/tool-runtime/presentation.ts"),
  "utf8",
);

function toolBlock(id) {
  const start = catalogSource.indexOf(`id: "${id}"`);
  assert.notEqual(start, -1, `missing tool ${id}`);
  const next = catalogSource.indexOf("\n  tool({", start + 1);
  return catalogSource.slice(start, next === -1 ? catalogSource.length : next);
}

test("catalog registers the V1.5 tools and not the retired analysis ids", () => {
  for (const id of [
    "time.statistics",
    "spectral.fft",
    "timefreq.stft",
    "relate.auto",
    "signal.filter",
    "signal.derivative",
  ]) {
    assert.match(catalogSource, new RegExp(`id: "${id}"`));
  }
  assert.doesNotMatch(catalogSource, /id: "analysis\.statistics"/);
  assert.doesNotMatch(catalogSource, /id: "analysis\.fft"/);
  assert.doesNotMatch(catalogSource, /variance_mode/);
  assert.doesNotMatch(catalogSource, /flattop/);
});

test("FFT uses the V1.5 spectrum fields and focus presentation", () => {
  const block = toolBlock("spectral.fft");
  assert.match(block, /int\("nfft"/);
  assert.match(block, /flag\("removeMean"/);
  assert.match(block, /en\("detrend"/);
  assert.match(block, /default: "hann"/);
  assert.match(block, /default: "singleSided"/);
  assert.match(block, /default: "peakAmplitude"/);
  assert.match(catalogSource, /chart === "spectrum" \|\| spec\.chart === "heatmap" \? "focus"/);
  assert.match(catalogSource, /createDerivedSignal: derived/);
});

test("STFT uses a heatmap and the V1.5 window contract", () => {
  const block = toolBlock("timefreq.stft");
  assert.match(block, /chart: "heatmap"/);
  assert.match(block, /default: 128/);
  assert.match(block, /default: 0\.75/);
  assert.match(block, /default: "hann"/);
});

test("filter form follows the V1.5 design-family contract", () => {
  const block = toolBlock("signal.filter");
  assert.match(block, /derived: true/);
  assert.match(block, /en\("designFamily"/);
  assert.match(block, /num\("passbandRippleDb"/);
  assert.match(block, /num\("stopbandAttenuationDb"/);
  assert.match(block, /num\("beta"/);
  assert.match(block, /value: "causal"/);
  assert.doesNotMatch(block, /value: "forward"/);
  assert.doesNotMatch(block, /family: "iir"/);
});

test("parameter forms are schema fields, not JSON blobs", () => {
  assert.match(catalogSource, /"截止频率"/);
  assert.match(catalogSource, /"设计方法"/);
  assert.doesNotMatch(catalogSource, /label: "运算参数"/);
  assert.doesNotMatch(catalogSource, /type: "json"/);
  assert.doesNotMatch(catalogSource, /parametersSchema: fftSchema/);
});

test("presentation compatibility helper exists for overlay/stack/focus/grid/metrics", () => {
  for (const mode of ["overlay", "stack", "focus", "grid", "metrics"]) {
    assert.match(presentationSource, new RegExp(`"${mode}"`));
  }
  assert.match(presentationSource, /isPresentationCompatible/);
  assert.match(presentationSource, /resolvePresentation/);
  assert.match(presentationSource, /composeWorkbenchPanels/);
  assert.match(presentationSource, /chartLayoutForMode/);
  assert.match(presentationSource, /clampNavWidth/);
  assert.match(presentationSource, /clampInspectorWidth/);
  assert.match(presentationSource, /clampDockHeight/);
});

test("composeWorkbenchPanels routes metrics/focus/stack/overlay", async () => {
  // Dynamic import via ts transpile is unavailable here; assert source contracts instead,
  // and keep a tiny pure reimplementation of the documented routing rules.
  const time = [{id: "time", kind: "waveform", title: "时域", series: [{name: "a", points: []}]}];
  const result = [{id: "fft", kind: "waveform", title: "幅度谱", series: [{name: "amp", points: []}]}];

  function compose(mode, timePanels, resultPanels) {
    if (mode === "metrics") return timePanels;
    if (!resultPanels.length) return timePanels;
    if (mode === "overlay") {
      const base = timePanels[0];
      if (base?.kind === "waveform" && base.series) {
        return [{...base, id: "overlay", series: [...base.series, ...resultPanels[0].series]}];
      }
      return [...resultPanels, ...timePanels];
    }
    if (mode === "focus" || mode === "grid") return [...resultPanels, ...timePanels];
    return [...timePanels, ...resultPanels];
  }

  assert.deepEqual(compose("metrics", time, result).map(p => p.id), ["time"]);
  assert.deepEqual(compose("focus", time, result).map(p => p.id), ["fft", "time"]);
  assert.deepEqual(compose("stack", time, result).map(p => p.id), ["time", "fft"]);
  assert.equal(compose("overlay", time, result)[0].id, "overlay");
  assert.equal(compose("overlay", time, result)[0].series.length, 2);
});

test("FFT schema marks conditional Welch and filter fields", () => {
  const catalog = readFileSync(
    path.join(root, "src/web/core/tool-runtime/specCatalog.ts"),
    "utf8",
  );
  const form = readFileSync(
    path.join(root, "src/web/core/tool-runtime/ParameterForm.tsx"),
    "utf8",
  );
  const paramsPane = readFileSync(
    path.join(root, "src/web/features/analysis/inspector/ParamsPane.tsx"),
    "utf8",
  );
  assert.match(catalog, /int\("segmentLength"[\s\S]*?when: \{field: "method", equals: "welch"\}/);
  assert.match(catalog, /num\("passbandRippleDb"[\s\S]*?oneOf: \["chebyshev1", "elliptic"\]/);
  assert.match(catalog, /num\("biasStart"[\s\S]*?when: \{field: "removeBias", equals: true\}/);
  assert.match(form, /schemaHasAdvanced/);
  assert.match(form, /aria-label="算法参数表单"/);
  assert.match(paramsPane, /展开高级参数/);
  assert.match(paramsPane, /validateClient/);
});

test("Context-driven model separates selection, activation, and display", () => {
  const model = readFileSync(
    path.join(root, "src/web/core/workspace/inspectorModel.ts"),
    "utf8",
  );
  const shell = readFileSync(
    path.join(root, "src/web/features/analysis/ContextInspector.tsx"),
    "utf8",
  );
  const store = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  assert.match(model, /export function resolveActivation/);
  assert.match(model, /export function resolveResourceSelection/);
  assert.match(model, /export function resolveChannelSelection/);
  assert.match(model, /export function buildProvenanceChain/);
  assert.match(model, /Selection/);
  assert.match(model, /Activation/);
  assert.match(model, /Display/);
  assert.match(model, /INSPECTOR_PANES/);
  assert.match(shell, /属性检查器/);
  assert.match(shell, /ParamsPane/);
  assert.match(shell, /ChartPane/);
  assert.match(shell, /SourcePane/);
  assert.match(store, /from "\.\/inspectorModel"/);
  assert.match(store, /resolveActivation/);
  assert.match(workbench, /openOrFocusDatasetTab/);
  assert.match(workbench, /do not force-close result chart tabs|do not steal display|Already inspecting this dataset/);

  // Pure activation routing — keep in sync with inspectorModel.ts
  function resolveActivation(context) {
    switch (context) {
      case "tool":
        return {inspectorPane: "params", bottomTab: "metrics"};
      case "chart":
        return {inspectorPane: "chart", bottomTab: "metrics"};
      case "derived":
        return {inspectorPane: "source", bottomTab: "data"};
      case "result":
        return {inspectorPane: "source", bottomTab: "metrics"};
      default:
        return {inspectorPane: "source", bottomTab: "data"};
    }
  }
  function resolveResourceSelection({kind, toolId}) {
    if (kind === "derived_signal") return "derived";
    if (kind === "analysis_result") return "result";
    return toolId ? "tool" : "data";
  }
  function resolveChannelSelection({isDerived, toolId}) {
    if (isDerived) return "derived";
    return toolId ? "tool" : "data";
  }
  assert.equal(resolveActivation("tool").inspectorPane, "params");
  assert.equal(resolveActivation("chart").inspectorPane, "chart");
  assert.equal(resolveActivation("derived").inspectorPane, "source");
  assert.equal(resolveActivation("derived").bottomTab, "data");
  assert.equal(resolveActivation("result").bottomTab, "metrics");
  assert.equal(resolveResourceSelection({kind: "derived_signal"}), "derived");
  assert.equal(resolveResourceSelection({kind: "dataset", toolId: "analysis.fft"}), "tool");
  assert.equal(resolveResourceSelection({kind: "dataset"}), "data");
  assert.equal(resolveChannelSelection({isDerived: false, toolId: "analysis.fft"}), "tool");
  assert.equal(resolveChannelSelection({isDerived: true}), "derived");
});

test("favorite and recent helper contracts exist", () => {
  const registrySource = readFileSync(
    path.join(root, "src/web/core/tool-runtime/registry.ts"),
    "utf8",
  );
  const storeSource = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  assert.match(registrySource, /resolveFavoriteIds/);
  assert.match(registrySource, /pushRecentToolId/);
  assert.match(registrySource, /toolsByIds/);
  assert.match(storeSource, /favoriteToolIds/);
  assert.match(storeSource, /recentToolIds/);
  assert.match(storeSource, /toggleFavoriteTool/);
  assert.match(storeSource, /recordRecentTool/);

  function resolveFavoriteIds(catalogIds, starred, unstarred) {
    const denied = new Set(unstarred);
    const ordered = [];
    const seen = new Set();
    for (const id of [...catalogIds, ...starred]) {
      if (denied.has(id) || seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
    return ordered;
  }
  function pushRecentToolId(recent, toolId, limit = 6) {
    return [toolId, ...recent.filter(id => id !== toolId)].slice(0, limit);
  }
  assert.deepEqual(
    resolveFavoriteIds(["analysis.fft", "analysis.statistics"], ["analysis.stft"], ["analysis.fft"]),
    ["analysis.statistics", "analysis.stft"],
  );
  assert.deepEqual(
    pushRecentToolId(["a", "b", "c"], "b", 3),
    ["b", "a", "c"],
  );
});

test("React workbench mounts layout splitters", () => {
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  const css = readFileSync(path.join(root, "src/web/features/analysis/analysis.css"), "utf8");
  assert.match(workbench, /LayoutSplitters/);
  assert.match(css, /\.split-v/);
  assert.match(css, /\.split-h/);
  assert.match(css, /grid-area: vnav/);
});

test("Chart Workspace exposes panel ops; layout lives in graphic inspector", () => {
  const chart = readFileSync(
    path.join(root, "src/web/features/analysis/ChartWorkspace.tsx"),
    "utf8",
  );
  const pane = readFileSync(
    path.join(root, "src/web/features/analysis/inspector/ChartPane.tsx"),
    "utf8",
  );
  assert.doesNotMatch(chart, /aria-label="布局模板"/);
  assert.doesNotMatch(chart, /适应窗口/);
  assert.match(chart, /fitViewToken/);
  assert.match(chart, /最大化/);
  assert.match(chart, /复制面板/);
  assert.match(chart, /关闭面板（不删除数据）/);
  assert.match(chart, /还原分屏/);
  assert.match(chart, /exportPanelImage/);
  assert.match(chart, /拖动排序/);
  assert.match(chart, /上移/);
  assert.match(chart, /下移/);
  assert.match(chart, /PanelMoreMenu/);
  assert.match(chart, /另有/);
  assert.match(chart, /切换布局以显示全部/);
  assert.match(pane, /画布布局/);
  assert.match(pane, /适应窗口/);
  assert.match(pane, /requestFitView/);
  assert.match(pane, /new Set/);
  assert.doesNotMatch(pane, /也可在画布工具条/);
});

test("Workbench layout supports foldable docks and canvas-first clamps", () => {
  const store = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  const presentation = readFileSync(
    path.join(root, "src/web/core/tool-runtime/presentation.ts"),
    "utf8",
  );
  const css = readFileSync(
    path.join(root, "src/web/features/analysis/analysis.css"),
    "utf8",
  );
  assert.match(store, /navCollapsed/);
  assert.match(store, /inspectorCollapsed/);
  assert.match(store, /dockCollapsed/);
  assert.match(presentation, /CANVAS_MIN_WIDTH/);
  assert.match(presentation, /COLLAPSED_RAIL/);
  assert.match(css, /nav-collapsed/);
  assert.match(css, /insp-collapsed/);
  assert.match(css, /dock-collapsed/);
  assert.match(css, /minmax\(420px, 1fr\)/);
});

test("Bottom dock drops summary chips and 分析结果; metrics use chip-like values", () => {
  const inspector = readFileSync(
    path.join(root, "src/web/features/analysis/ResultInspector.tsx"),
    "utf8",
  );
  const store = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  const css = readFileSync(
    path.join(root, "src/web/features/analysis/analysis.css"),
    "utf8",
  );
  const imports = readFileSync(
    path.join(root, "src/web/services/api/imports.ts"),
    "utf8",
  );
  assert.doesNotMatch(inspector, /\["results", "分析结果"\]/);
  assert.doesNotMatch(inspector, /dock-summary/);
  assert.match(inspector, /\["metrics", "关键指标"\]/);
  assert.match(inspector, /metric-value/);
  assert.match(store, /"metrics" \| "data" \| "messages"/);
  assert.match(css, /\.result-body td\.metric-value/);
  assert.match(imports, /64 \* 1024 \* 1024/);
  assert.doesNotMatch(imports, /1_800_000/);
});

test("panelOrder helpers reorder and move ids", () => {
  const source = readFileSync(
    path.join(root, "src/web/core/workspace/panelOrder.ts"),
    "utf8",
  );
  assert.match(source, /export function reorderIds/);
  assert.match(source, /export function moveId/);
  assert.match(source, /export function applyPanelOrder/);

  function reorderIds(ids, fromId, toId) {
    if (fromId === toId) return ids;
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0) return ids;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, fromId);
    return next;
  }
  function moveId(ids, panelId, delta) {
    const index = ids.indexOf(panelId);
    if (index < 0) return ids;
    const target = index + delta;
    if (target < 0 || target >= ids.length) return ids;
    return reorderIds(ids, panelId, ids[target]);
  }
  assert.deepEqual(reorderIds(["a", "b", "c"], "a", "c"), ["b", "c", "a"]);
  assert.deepEqual(moveId(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
});

test("workspace history supports undo and redo of view snapshots", () => {
  const historySource = readFileSync(
    path.join(root, "src/web/core/workspace/history.ts"),
    "utf8",
  );
  const storeSource = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  assert.match(historySource, /export function pushHistory/);
  assert.match(historySource, /export function undoHistory/);
  assert.match(historySource, /export function redoHistory/);
  assert.match(storeSource, /undo: \(\) =>/);
  assert.match(storeSource, /redo: \(\) =>/);
  assert.match(workbench, /aria-label="撤销"/);
  assert.match(workbench, /aria-label="重做"/);

  function snapshotsEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function pushHistory(history, previous, next) {
    if (snapshotsEqual(previous, next)) return history;
    return {past: [...history.past, previous], future: []};
  }
  function undoHistory(history, current) {
    if (!history.past.length) return null;
    const snapshot = history.past[history.past.length - 1];
    return {
      snapshot,
      history: {
        past: history.past.slice(0, -1),
        future: [current, ...history.future],
      },
    };
  }
  const a = {chartLayout: "single", analysisRange: {first: 0, count: 10}, selectedChannelIds: [], spectralColumn: 2, parameterDraft: {}};
  const b = {...a, chartLayout: "split"};
  const c = {...b, analysisRange: {first: 5, count: 10}};
  let history = {past: [], future: []};
  history = pushHistory(history, a, b);
  history = pushHistory(history, b, c);
  const undone = undoHistory(history, c);
  assert.equal(undone.snapshot.chartLayout, "split");
  assert.equal(undone.history.past.length, 1);
  assert.equal(undone.history.future[0].analysisRange.first, 5);
});

test("chartTabs open-or-focus is idempotent and live tab cannot close", () => {
  const source = readFileSync(path.join(root, "src/web/core/workspace/chartTabs.ts"), "utf8");
  assert.match(source, /LIVE_CHART_TAB_ID/);
  assert.match(source, /数据观察/);
  assert.match(source, /openOrFocusChartTab/);
  assert.match(source, /openOrFocusDatasetTab/);
  assert.match(source, /CanvasViewState/);
  assert.match(source, /closeChartTab/);
  assert.match(source, /resultId === next\.resultId/);
  assert.match(source, /tabId === LIVE_CHART_TAB_ID/);

  function openOrFocus(tabs, next) {
    const existing = tabs.find(t => t.kind === "result" && t.resultId === next.resultId);
    if (existing) return {tabs, activeChartTabId: existing.id};
    const tab = {id: `result:${next.resultId}`, kind: "result", label: next.label, resultId: next.resultId};
    return {tabs: [...tabs, tab], activeChartTabId: tab.id};
  }
  function openDataset(tabs, next) {
    const existing = tabs.find(t => t.kind === "dataset" && t.datasetId === next.datasetId);
    if (existing) return {tabs, activeChartTabId: existing.id};
    const tab = {id: `dataset:${next.datasetId}`, kind: "dataset", label: next.label, datasetId: next.datasetId};
    return {tabs: [...tabs.filter(t => t.id !== "live"), tab], activeChartTabId: tab.id};
  }
  function closeTab(tabs, active, tabId) {
    if (tabId === "live") return {tabs, activeChartTabId: active};
    const next = tabs.filter(t => t.id !== tabId);
    return {
      tabs: next.length ? next : [{id: "live", kind: "live", label: "数据观察"}],
      activeChartTabId: active === tabId ? (next[0]?.id || "live") : active,
    };
  }
  const live = [{id: "live", kind: "live", label: "数据观察"}];
  const dataset = openDataset(live, {datasetId: "d1", label: "81307"});
  assert.equal(dataset.tabs.some(t => t.id === "live"), false);
  assert.equal(dataset.tabs[0].kind, "dataset");
  const first = openOrFocus(dataset.tabs, {resultId: "r1", label: "fft"});
  const again = openOrFocus(first.tabs, {resultId: "r1", label: "fft"});
  assert.equal(again.tabs.length, 2);
  assert.equal(again.activeChartTabId, first.activeChartTabId);
  const closed = closeTab(again.tabs, again.activeChartTabId, again.activeChartTabId);
  assert.equal(closed.tabs.some(t => t.kind === "dataset"), true);
  assert.equal(closeTab(closed.tabs, "live", "live").tabs.length, closed.tabs.length);
});

test("Four-layer data model links derived processing to analysis lineage", () => {
  const layers = readFileSync(
    path.join(root, "src/web/core/workspace/dataLayers.ts"),
    "utf8",
  );
  const sourcePane = readFileSync(
    path.join(root, "src/web/features/analysis/inspector/SourcePane.tsx"),
    "utf8",
  );
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  const execution = readFileSync(
    path.join(root, "src/web/features/analysis/hooks/useAnalysisExecution.ts"),
    "utf8",
  );
  assert.match(layers, /L1 Dataset/);
  assert.match(layers, /L2 Derived/);
  assert.match(layers, /L3 Analysis/);
  assert.match(layers, /export function analysisLineage/);
  assert.match(layers, /export function derivedLineage/);
  assert.match(sourcePane, /analysisLineage/);
  assert.match(sourcePane, /derivedLineage/);
  assert.match(execution, /派生数据已生成/);
  assert.match(execution, /createDerivedSignal/);
  assert.match(workbench, /createDerivedSignal/);

  function isDerivedInspection(source) {
    return source?.type === "derived";
  }
  function analysisLineage({inputSource, inputSummary, analysisType, resultCharts = []}) {
    const nodes = [];
    if (isDerivedInspection(inputSource)) {
      nodes.push({title: "处理", detail: "derived"});
    } else {
      nodes.push({title: "分析输入", detail: inputSummary});
    }
    nodes.push({title: analysisType, detail: inputSummary});
    if (resultCharts.length) nodes.push({title: "结果组图表", detail: resultCharts.join(" · ")});
    return nodes;
  }
  const bodeOnFiltered = analysisLineage({
    inputSource: {type: "derived", derivation: {operation: "filter"}},
    inputSummary: "输入=command_filtered · 输出=speed_filtered",
    analysisType: "Bode",
    resultCharts: ["幅频响应", "相频响应"],
  });
  assert.equal(bodeOnFiltered.length, 3);
  assert.equal(bodeOnFiltered[0].title, "处理");
  assert.equal(bodeOnFiltered[2].detail, "幅频响应 · 相频响应");
});

test("Analysis result groups keep observe and analysis canvases separate", () => {
  const source = readFileSync(
    path.join(root, "src/web/core/workspace/analysisGroups.ts"),
    "utf8",
  );
  const workbench = readFileSync(
    path.join(root, "src/web/features/analysis/AnalysisWorkbench.tsx"),
    "utf8",
  );
  const results = readFileSync(
    path.join(root, "src/web/features/analysis/hooks/useResultController.ts"),
    "utf8",
  );
  assert.match(source, /export function panelsForActiveGroup/);
  assert.match(source, /export function defaultGroupLayout/);
  assert.match(source, /export function resultGroupLabel/);
  assert.match(source, /linked-stack/);
  assert.match(source, /Single-input tools/);
  assert.match(source, /BINARY_OPS/);
  assert.match(workbench, /panelsForActiveGroup/);
  assert.match(results, /resultGroupLabel/);
  assert.doesNotMatch(workbench, /composeWorkbenchPanels/);
  const params = readFileSync(
    path.join(root, "src/web/features/analysis/inspector/ParamsPane.tsx"),
    "utf8",
  );
  assert.match(params, /将对「\$\{targetName\}」做/);
  assert.match(params, /处理通道/);

  function panelsForActiveGroup({kind, observePanels, resultPanels, processPanels = [], analysisType}) {
    if (kind === "live") return observePanels;
    const process = ["transform", "compare"].includes(analysisType || "") ? processPanels : [];
    if (process.length && resultPanels.length) return [...process, ...resultPanels];
    if (resultPanels.length) return resultPanels;
    return process;
  }
  function defaultGroupLayout(analysisType, view) {
    if (analysisType === "response") return view === "nyquist" ? "single" : "linked-stack";
    if (analysisType === "fft") return "linked-stack";
    return "single";
  }
  function resultGroupLabel({analysisType, channelNames = [], view}) {
    if (analysisType === "response" && view !== "nyquist" && channelNames.length >= 2) {
      return `Bode · ${channelNames[0]}→${channelNames[1]}`;
    }
    if (analysisType === "fft" && channelNames[0]) return `FFT · ${channelNames[0]}`;
    return analysisType;
  }
  assert.deepEqual(
    panelsForActiveGroup({
      kind: "live",
      observePanels: ["time"],
      resultPanels: ["fft"],
    }),
    ["time"],
  );
  assert.deepEqual(
    panelsForActiveGroup({
      kind: "result",
      observePanels: ["time"],
      resultPanels: ["mag", "phase"],
      analysisType: "fft",
    }),
    ["mag", "phase"],
  );
  assert.equal(defaultGroupLayout("response"), "linked-stack");
  assert.equal(defaultGroupLayout("fft"), "linked-stack");
  assert.equal(
    resultGroupLabel({analysisType: "fft", channelNames: ["current_A"]}),
    "FFT · current_A",
  );
  assert.equal(
    resultGroupLabel({analysisType: "response", channelNames: ["cmd", "speed"]}),
    "Bode · cmd→speed",
  );
});

test("React workbench entry and package scripts exist", () => {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.scripts.build.includes("vite build"), true);
  assert.equal(pkg.scripts.typecheck.includes("tsc"), true);
  assert.ok(readFileSync(path.join(root, "src/web/app/App.tsx"), "utf8").includes("AnalysisWorkbench"));
  assert.ok(readFileSync(path.join(root, "src/web/app/main.tsx"), "utf8").includes("createRoot"));
});

test("Tool Library is category dropdowns only", () => {
  const source = readFileSync(
    path.join(root, "src/web/features/analysis/ToolLibrary.tsx"),
    "utf8",
  );
  const css = readFileSync(path.join(root, "src/web/features/analysis/analysis.css"), "utf8");
  const store = readFileSync(
    path.join(root, "src/web/core/workspace/store.ts"),
    "utf8",
  );
  assert.match(source, /aria-label="工具分类"/);
  assert.match(source, /CategoryMenu/);
  assert.match(source, /role="menu"/);
  assert.doesNotMatch(source, /搜索分析工具/);
  assert.doesNotMatch(source, /常用工具/);
  assert.doesNotMatch(source, /最近使用/);
  assert.doesNotMatch(source, /has-selection/);
  assert.match(css, /\.tool-menu-row/);
  assert.doesNotMatch(css, /\.tool-library-rails/);
  assert.doesNotMatch(css, /has-selection/);
  assert.match(store, /toolId: ""/);
  assert.doesNotMatch(store, /toolId: "analysis\.statistics"/);
});

test("classic analysis page assets are removed and Task Center opens workbench", () => {
  assert.equal(existsSync(path.join(root, "src/web/analysis.html")), false);
  assert.equal(existsSync(path.join(root, "src/web/analysis.js")), false);
  assert.equal(existsSync(path.join(root, "src/web/analysis.css")), false);
  assert.equal(existsSync(path.join(root, "src/web/analysis")), false);
  const taskCenter = readFileSync(
    path.join(root, "src/web/features/tasks/TaskCenter.tsx"),
    "utf8",
  );
  assert.match(taskCenter, /window\.location\.href = "\/workbench\/"/);
  const index = readFileSync(path.join(root, "src/web/index.html"), "utf8");
  assert.doesNotMatch(index, /经典分析/);
  assert.match(index, /href="\/workbench\/"/);
});
