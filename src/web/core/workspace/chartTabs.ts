/**
 * Chart Workspace tabs = one canvas per workspace object (PRD §7.12.6.7–8).
 *   dataset → Dataset / DerivedSignal observe canvas (keyed by datasetId)
 *   result  → one Analysis Result Group (linked charts of a single task)
 *   live    → empty fallback when no dataset is open yet
 */

export const LIVE_CHART_TAB_ID = "live";

export type ChartTab = {
  id: string;
  kind: "live" | "dataset" | "result";
  label: string;
  /** AnalysisResult id when kind === "result". */
  resultId?: string;
  /** Dataset / DerivedSignal id when kind === "dataset". */
  datasetId?: string;
};

/** Per-canvas View bag (PRD View object) — independent across tabs. */
export type CanvasViewState = {
  chartLayout: "single" | "stack" | "split" | "grid";
  presentationOverride?: string;
  selectedDatasetId?: string;
  selectedChannelIds: string[];
  visibleChannelIds: string[];
  analysisRange: {first: number; count: number};
  hiddenPanelIds: string[];
  panelOrder: string[];
  maximizedPanelId?: string;
};

export function emptyCanvasView(
  partial?: Partial<CanvasViewState>,
): CanvasViewState {
  return {
    chartLayout: "single",
    selectedChannelIds: [],
    visibleChannelIds: [],
    analysisRange: {first: 0, count: 2048},
    hiddenPanelIds: [],
    panelOrder: [],
    ...partial,
  };
}

export function createLiveChartTab(label = "数据观察"): ChartTab {
  return {id: LIVE_CHART_TAB_ID, kind: "live", label};
}

export function resultChartTabId(resultId: string): string {
  return `result:${resultId}`;
}

export function datasetChartTabId(datasetId: string): string {
  return `dataset:${datasetId}`;
}

export function openOrFocusChartTab(
  tabs: ChartTab[],
  next: {resultId: string; label: string},
): {tabs: ChartTab[]; activeChartTabId: string} {
  const existing = tabs.find(tab => tab.kind === "result" && tab.resultId === next.resultId);
  if (existing) {
    return {tabs, activeChartTabId: existing.id};
  }
  const tab: ChartTab = {
    id: resultChartTabId(next.resultId),
    kind: "result",
    label: next.label.slice(0, 28) || next.resultId.slice(0, 8),
    resultId: next.resultId,
  };
  const base = tabs.length ? tabs : [createLiveChartTab()];
  return {tabs: [...base, tab], activeChartTabId: tab.id};
}

export function openOrFocusDatasetTab(
  tabs: ChartTab[],
  next: {datasetId: string; label: string},
): {tabs: ChartTab[]; activeChartTabId: string} {
  const existing = tabs.find(tab => tab.kind === "dataset" && tab.datasetId === next.datasetId);
  if (existing) {
    return {
      tabs: tabs.map(tab => (
        tab.id === existing.id
          ? {...tab, label: next.label.slice(0, 28) || tab.label}
          : tab
      )),
      activeChartTabId: existing.id,
    };
  }
  const tab: ChartTab = {
    id: datasetChartTabId(next.datasetId),
    kind: "dataset",
    label: next.label.slice(0, 28) || next.datasetId.slice(0, 8),
    datasetId: next.datasetId,
  };
  // Drop the empty live placeholder once a real dataset canvas exists.
  const withoutLive = tabs.filter(item => item.id !== LIVE_CHART_TAB_ID);
  return {tabs: [...withoutLive, tab], activeChartTabId: tab.id};
}

export function closeChartTab(
  tabs: ChartTab[],
  activeChartTabId: string,
  tabId: string,
): {tabs: ChartTab[]; activeChartTabId: string} {
  // Keep the empty live placeholder when it is the only observe canvas left.
  if (tabId === LIVE_CHART_TAB_ID) {
    return {tabs, activeChartTabId};
  }
  const index = tabs.findIndex(tab => tab.id === tabId);
  if (index < 0) return {tabs, activeChartTabId};
  const nextTabs = tabs.filter(tab => tab.id !== tabId);
  const ensured = nextTabs.length ? nextTabs : [createLiveChartTab()];
  if (activeChartTabId !== tabId) {
    return {tabs: ensured, activeChartTabId};
  }
  const fallback = ensured[Math.max(0, index - 1)] || ensured[0];
  return {tabs: ensured, activeChartTabId: fallback.id};
}

export function renameChartTab(tabs: ChartTab[], tabId: string, label: string): ChartTab[] {
  return tabs.map(tab => (tab.id === tabId ? {...tab, label: label.slice(0, 28) || tab.label} : tab));
}
