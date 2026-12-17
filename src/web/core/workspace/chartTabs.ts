/**
 * Chart Workspace tabs = workspace views.
 *   live   → 数据观察 (raw multi-channel overlay)
 *   result → one Analysis Result Group (linked charts of a single task)
 *
 * V1.14 Q23 — do not auto-flood the canvas with every run.
 */

export const LIVE_CHART_TAB_ID = "live";

export type ChartTab = {
  id: string;
  kind: "live" | "result";
  label: string;
  /** AnalysisResult id when kind === "result" (the result group identity). */
  resultId?: string;
};

export function createLiveChartTab(label = "数据观察"): ChartTab {
  return {id: LIVE_CHART_TAB_ID, kind: "live", label};
}

export function resultChartTabId(resultId: string): string {
  return `result:${resultId}`;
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
  const base = tabs.some(item => item.id === LIVE_CHART_TAB_ID) ? tabs : [createLiveChartTab(), ...tabs];
  return {tabs: [...base, tab], activeChartTabId: tab.id};
}

export function closeChartTab(
  tabs: ChartTab[],
  activeChartTabId: string,
  tabId: string,
): {tabs: ChartTab[]; activeChartTabId: string} {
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
