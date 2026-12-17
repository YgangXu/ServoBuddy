/** Workspace / UI state owned by Zustand (not server authority). */

import {create} from "zustand";
import {persist} from "zustand/middleware";
import type {PresentationMode, QualityPolicy} from "@/shared/types/analysis";
import {pushRecentToolId} from "@/core/tool-runtime/registry";
import {
  LIVE_CHART_TAB_ID,
  closeChartTab as closeChartTabPure,
  createLiveChartTab,
  emptyCanvasView,
  openOrFocusChartTab as openOrFocusChartTabPure,
  openOrFocusDatasetTab as openOrFocusDatasetTabPure,
  type CanvasViewState,
  type ChartTab,
} from "./chartTabs";
import {
  type HistoryState,
  type UndoableSnapshot,
  pushHistory,
  redoHistory,
  undoHistory,
} from "./history";
import {
  resolveActivation,
  type ChartLayoutTemplate,
  type InspectorContext,
  type InspectorPane,
} from "./inspectorModel";

export type {
  ChartLayoutTemplate,
  InspectorContext,
  InspectorPane,
  WorkbenchActivation,
} from "./inspectorModel";
export {
  LAYOUT_LABELS,
  defaultInspectorPane,
  resolveActivation,
  resolveChannelSelection,
  resolveResourceSelection,
} from "./inspectorModel";

export type QualityPolicyMode = "valid" | "valid_saturated";

export const QUALITY_POLICIES: Record<QualityPolicyMode, QualityPolicy> = {
  valid: {include_codes: [0], exclude_codes: [1, 2, 3, 4]},
  valid_saturated: {include_codes: [0, 2], exclude_codes: [1, 3, 4]},
};

export interface ComparisonSelection {
  datasetId: string;
  channelId: string;
  first: number;
  manifestHash?: string;
}

export type {CanvasViewState, ChartTab};

function snapshotCanvasView(state: WorkspaceState): CanvasViewState {
  return {
    chartLayout: state.chartLayout,
    presentationOverride: state.presentationOverride,
    selectedDatasetId: state.selectedDatasetId,
    selectedChannelIds: [...state.selectedChannelIds],
    visibleChannelIds: [...state.visibleChannelIds],
    analysisRange: {...state.analysisRange},
    hiddenPanelIds: [...(state.canvasViews[state.activeChartTabId]?.hiddenPanelIds || [])],
    panelOrder: [...(state.canvasViews[state.activeChartTabId]?.panelOrder || [])],
    maximizedPanelId: state.canvasViews[state.activeChartTabId]?.maximizedPanelId,
  };
}

function applyCanvasView(view: CanvasViewState): Partial<WorkspaceState> {
  return {
    chartLayout: view.chartLayout,
    presentationOverride: view.presentationOverride as PresentationMode | undefined,
    selectedDatasetId: view.selectedDatasetId,
    selectedChannelIds: [...view.selectedChannelIds],
    visibleChannelIds: [...view.visibleChannelIds],
    analysisRange: {...view.analysisRange},
  };
}

export interface WorkspaceState {
  toolId: string;
  toolQuery: string;
  parameterDraft: Record<string, unknown>;
  presentationOverride?: PresentationMode;
  inspectorContext: InspectorContext;
  inspectorPane: InspectorPane;
  leftTab: "resources" | "history";
  bottomTab: "metrics" | "data" | "messages";
  navWidth: number;
  inspectorWidth: number;
  dockHeight: number;
  /** Fold left resource tree to a thin rail. */
  navCollapsed: boolean;
  /** Fold right context inspector to a thin rail. */
  inspectorCollapsed: boolean;
  /** Fold bottom result inspector to tabs-only strip. */
  dockCollapsed: boolean;
  chartLayout: ChartLayoutTemplate;
  chartTabs: ChartTab[];
  activeChartTabId: string;
  /** Per-tab View bags — switching tabs restores without mutating siblings. */
  canvasViews: Record<string, CanvasViewState>;
  /** Bump to ask ChartWorkspace to fit visible waveforms (图形检查器). */
  fitViewToken: number;
  /** User-starred tool ids (in addition to catalog favorites). */
  favoriteToolIds: string[];
  /** User-unstarred catalog favorites. */
  unfavoriteToolIds: string[];
  /** Most-recently-used tool ids (newest first). */
  recentToolIds: string[];
  selectedDatasetId?: string;
  /** Analysis input channels (ordered). Independent from chart visibility. */
  selectedChannelIds: string[];
  /** Observe-chart overlay channels (勾选显隐). Independent from analysis input. */
  visibleChannelIds: string[];
  selectedResultId?: string;
  analysisRange: {first: number; count: number};
  qualityPolicyMode: QualityPolicyMode;
  comparison?: ComparisonSelection;
  spectralColumn: number;
  message: string;
  history: HistoryState;
  setToolId: (toolId: string) => void;
  setToolQuery: (query: string) => void;
  setParameterDraft: (draft: Record<string, unknown>) => void;
  /** Replace draft without recording undo history (tool defaults / hydration). */
  hydrateParameterDraft: (draft: Record<string, unknown>) => void;
  patchParameterDraft: (patch: Record<string, unknown>) => void;
  setPresentationOverride: (mode?: PresentationMode) => void;
  setInspectorContext: (context: InspectorContext) => void;
  setInspectorPane: (pane: InspectorPane) => void;
  setLeftTab: (tab: "resources" | "history") => void;
  setBottomTab: (tab: WorkspaceState["bottomTab"]) => void;
  setSizes: (sizes: Partial<Pick<WorkspaceState, "navWidth" | "inspectorWidth" | "dockHeight">>) => void;
  setNavCollapsed: (collapsed: boolean) => void;
  setInspectorCollapsed: (collapsed: boolean) => void;
  setDockCollapsed: (collapsed: boolean) => void;
  setChartLayout: (layout: ChartLayoutTemplate) => void;
  openOrFocusChartTab: (next: {resultId: string; label: string}) => void;
  openOrFocusDatasetTab: (next: {datasetId: string; label: string}) => void;
  setActiveChartTab: (tabId: string) => void;
  closeChartTab: (tabId: string) => void;
  patchActiveCanvasView: (patch: Partial<CanvasViewState>) => void;
  requestFitView: () => void;
  toggleFavoriteTool: (toolId: string, catalogFavorite: boolean) => void;
  recordRecentTool: (toolId: string) => void;
  setSelectedDatasetId: (id?: string) => void;
  setSelectedChannelIds: (ids: string[]) => void;
  setVisibleChannelIds: (ids: string[]) => void;
  /** Toggle observe visibility. When datasetId is set, update that object's View bag. */
  toggleVisibleChannel: (channelId: string, datasetId?: string) => void;
  setSelectedResultId: (id?: string) => void;
  setAnalysisRange: (range: {first: number; count: number}) => void;
  setQualityPolicyMode: (mode: QualityPolicyMode) => void;
  setComparison: (comparison?: ComparisonSelection) => void;
  setSpectralColumn: (column: number) => void;
  setMessage: (message: string) => void;
  undo: () => boolean;
  redo: () => boolean;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

export function toolSampleLimit(toolId: string): number {
  return ["spectral.fft", "spectral.psd", "spectral.asd", "spectral.frf", "spectral.csd", "spectral.coherence"].includes(toolId) ? 1048576 : 32768;
}

function captureUndoable(state: WorkspaceState): UndoableSnapshot {
  return {
    presentationOverride: state.presentationOverride,
    chartLayout: state.chartLayout,
    analysisRange: {...state.analysisRange},
    selectedChannelIds: [...state.selectedChannelIds],
    visibleChannelIds: [...state.visibleChannelIds],
    spectralColumn: state.spectralColumn,
    parameterDraft: {...state.parameterDraft},
  };
}

function applyUndoable(snapshot: UndoableSnapshot) {
  return {
    presentationOverride: snapshot.presentationOverride as PresentationMode | undefined,
    chartLayout: snapshot.chartLayout as ChartLayoutTemplate,
    analysisRange: {...snapshot.analysisRange},
    selectedChannelIds: [...snapshot.selectedChannelIds],
    visibleChannelIds: [...(snapshot.visibleChannelIds || [])],
    spectralColumn: snapshot.spectralColumn,
    parameterDraft: {...snapshot.parameterDraft},
  };
}

function withHistory(
  state: WorkspaceState,
  patch: Partial<WorkspaceState>,
): Partial<WorkspaceState> {
  const next = {...state, ...patch} as WorkspaceState;
  const previous = captureUndoable(state);
  const upcoming = captureUndoable(next);
  return {
    ...patch,
    history: pushHistory(state.history, previous, upcoming),
  };
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      // No tool selected until the user picks one — category menus stay grey.
      toolId: "",
      toolQuery: "",
      parameterDraft: {},
      presentationOverride: undefined,
      inspectorContext: "tool",
      inspectorPane: "params",
      leftTab: "resources",
      bottomTab: "metrics",
      navWidth: 208,
      inspectorWidth: 280,
      dockHeight: 160,
      navCollapsed: false,
      inspectorCollapsed: false,
      dockCollapsed: false,
      chartLayout: "single",
      chartTabs: [createLiveChartTab()],
      activeChartTabId: LIVE_CHART_TAB_ID,
      canvasViews: {[LIVE_CHART_TAB_ID]: emptyCanvasView()},
      fitViewToken: 0,
      favoriteToolIds: [],
      unfavoriteToolIds: [],
      recentToolIds: [],
      selectedChannelIds: [],
      visibleChannelIds: [],
      analysisRange: {first: 0, count: 2048},
      qualityPolicyMode: "valid",
      spectralColumn: 2,
      message: "",
      history: {past: [], future: []},
      // Selection of a tool activates 参数 — does not clear chart tabs / results.
      setToolId: toolId => {
        const activation = resolveActivation("tool");
        set({
          toolId,
          inspectorContext: "tool",
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        });
      },
      setToolQuery: toolQuery => set({toolQuery}),
      setParameterDraft: parameterDraft => set(state => withHistory(state, {parameterDraft})),
      hydrateParameterDraft: parameterDraft => set(state => {
        const current = state.parameterDraft;
        const keys = Object.keys(parameterDraft);
        if (
          keys.length === Object.keys(current).length
          && keys.every(key => parameterDraft[key] === current[key])
        ) {
          return state;
        }
        return {parameterDraft};
      }),
      patchParameterDraft: patch => set(state => withHistory(state, {
        parameterDraft: {...state.parameterDraft, ...patch},
      })),
      setPresentationOverride: presentationOverride => set(state => {
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        return withHistory(state, {
          presentationOverride,
          canvasViews: {
            ...state.canvasViews,
            [state.activeChartTabId]: {...current, presentationOverride},
          },
        });
      }),
      // Selection only updates inspection context + activation; display tabs stay.
      setInspectorContext: inspectorContext => {
        const activation = resolveActivation(inspectorContext);
        set({
          inspectorContext,
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        });
      },
      setInspectorPane: inspectorPane => set({inspectorPane}),
      setLeftTab: leftTab => set({leftTab}),
      setBottomTab: bottomTab => set({bottomTab}),
      setSizes: sizes => set(sizes),
      setNavCollapsed: navCollapsed => set({navCollapsed}),
      setInspectorCollapsed: inspectorCollapsed => set({inspectorCollapsed}),
      setDockCollapsed: dockCollapsed => set({dockCollapsed}),
      setChartLayout: chartLayout => set(state => {
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        return withHistory(state, {
          chartLayout,
          canvasViews: {
            ...state.canvasViews,
            [state.activeChartTabId]: {...current, chartLayout},
          },
        });
      }),
      openOrFocusChartTab: next => set(state => {
        const routed = openOrFocusChartTabPure(state.chartTabs, next);
        const activation = resolveActivation("result");
        const snapshot = snapshotCanvasView(state);
        const views = {
          ...state.canvasViews,
          [state.activeChartTabId]: snapshot,
          [routed.activeChartTabId]: state.canvasViews[routed.activeChartTabId]
            || emptyCanvasView({
              chartLayout: state.chartLayout,
              // Keep dataset binding so auto-open does not steal back to observe.
              selectedDatasetId: snapshot.selectedDatasetId,
              selectedChannelIds: snapshot.selectedChannelIds,
              visibleChannelIds: snapshot.visibleChannelIds,
              analysisRange: snapshot.analysisRange,
            }),
        };
        const restored = views[routed.activeChartTabId];
        return {
          ...applyCanvasView(restored),
          chartTabs: routed.tabs,
          activeChartTabId: routed.activeChartTabId,
          canvasViews: views,
          // Never blank the active dataset when focusing a result canvas.
          selectedDatasetId: restored.selectedDatasetId || state.selectedDatasetId,
          selectedResultId: next.resultId,
          inspectorContext: "result",
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        };
      }),
      openOrFocusDatasetTab: next => set(state => {
        const routed = openOrFocusDatasetTabPure(state.chartTabs, next);
        const activation = resolveActivation("data");
        const snapshot = snapshotCanvasView(state);
        const existing = state.canvasViews[routed.activeChartTabId];
        const views = {
          ...state.canvasViews,
          [state.activeChartTabId]: snapshot,
          [routed.activeChartTabId]: existing || emptyCanvasView({
            selectedDatasetId: next.datasetId,
            chartLayout: state.chartLayout,
          }),
        };
        // Always bind the focused dataset id into the target canvas bag.
        views[routed.activeChartTabId] = {
          ...views[routed.activeChartTabId],
          selectedDatasetId: next.datasetId,
        };
        const restored = views[routed.activeChartTabId];
        return {
          ...applyCanvasView(restored),
          chartTabs: routed.tabs,
          activeChartTabId: routed.activeChartTabId,
          canvasViews: views,
          selectedDatasetId: next.datasetId,
          inspectorContext: "data",
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        };
      }),
      setActiveChartTab: tabId => set(state => {
        const tab = state.chartTabs.find(item => item.id === tabId);
        if (!tab || tab.id === state.activeChartTabId) return state;
        const snapshot = snapshotCanvasView(state);
        const views = {
          ...state.canvasViews,
          [state.activeChartTabId]: snapshot,
          [tabId]: state.canvasViews[tabId] || emptyCanvasView(),
        };
        const restored = views[tabId];
        if (tab.kind === "result") {
          const activation = resolveActivation("result");
          return {
            ...applyCanvasView(restored),
            activeChartTabId: tabId,
            canvasViews: views,
            selectedDatasetId: restored.selectedDatasetId || state.selectedDatasetId,
            selectedResultId: tab.resultId,
            inspectorContext: "result",
            inspectorPane: activation.inspectorPane,
            bottomTab: activation.bottomTab,
          };
        }
        const activation = resolveActivation(
          tab.kind === "dataset" && restored.selectedDatasetId ? "data" : "data",
        );
        return {
          ...applyCanvasView(restored),
          activeChartTabId: tabId,
          canvasViews: views,
          selectedDatasetId: tab.datasetId || restored.selectedDatasetId,
          inspectorContext: "data",
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        };
      }),
      closeChartTab: tabId => set(state => {
        const routed = closeChartTabPure(state.chartTabs, state.activeChartTabId, tabId);
        const active = routed.tabs.find(item => item.id === routed.activeChartTabId);
        const inspectorContext = active?.kind === "result" ? "result" as const : "data" as const;
        const activation = resolveActivation(inspectorContext);
        const {[tabId]: _removed, ...remainingViews} = state.canvasViews;
        const views = {
          ...remainingViews,
          [routed.activeChartTabId]: remainingViews[routed.activeChartTabId] || emptyCanvasView(),
        };
        const restored = views[routed.activeChartTabId];
        return {
          ...applyCanvasView(restored),
          chartTabs: routed.tabs,
          activeChartTabId: routed.activeChartTabId,
          canvasViews: views,
          selectedResultId: active?.kind === "result" ? active.resultId : state.selectedResultId,
          selectedDatasetId: active?.kind === "dataset"
            ? active.datasetId
            : restored.selectedDatasetId,
          inspectorContext,
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        };
      }),
      patchActiveCanvasView: patch => set(state => {
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        const next = {...current, ...patch};
        return {
          canvasViews: {...state.canvasViews, [state.activeChartTabId]: next},
          ...(patch.chartLayout ? {chartLayout: patch.chartLayout} : {}),
          ...(patch.presentationOverride !== undefined
            ? {presentationOverride: patch.presentationOverride as PresentationMode | undefined}
            : {}),
          ...(patch.selectedChannelIds ? {selectedChannelIds: patch.selectedChannelIds} : {}),
          ...(patch.visibleChannelIds ? {visibleChannelIds: patch.visibleChannelIds} : {}),
          ...(patch.analysisRange ? {analysisRange: patch.analysisRange} : {}),
        };
      }),
      requestFitView: () => set(state => ({fitViewToken: state.fitViewToken + 1})),
      toggleFavoriteTool: (toolId, catalogFavorite) => set(state => {
        const starred = new Set(state.favoriteToolIds);
        const unstarred = new Set(state.unfavoriteToolIds);
        const isFavorite = catalogFavorite
          ? !unstarred.has(toolId)
          : starred.has(toolId);
        if (isFavorite) {
          starred.delete(toolId);
          if (catalogFavorite) unstarred.add(toolId);
        } else {
          unstarred.delete(toolId);
          if (!catalogFavorite) starred.add(toolId);
        }
        return {
          favoriteToolIds: [...starred],
          unfavoriteToolIds: [...unstarred],
        };
      }),
      recordRecentTool: toolId => set(state => ({
        recentToolIds: pushRecentToolId(state.recentToolIds, toolId),
      })),
      setSelectedDatasetId: selectedDatasetId => set({selectedDatasetId,history:{past:[],future:[]}}),
      setSelectedChannelIds: selectedChannelIds => set(state => {
        const visibleChannelIds = Array.from(new Set([
          ...state.visibleChannelIds,
          ...selectedChannelIds,
        ]));
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        return withHistory(state, {
          selectedChannelIds,
          // Selecting for analysis also ensures the channel is on the observe chart.
          visibleChannelIds,
          canvasViews: {
            ...state.canvasViews,
            [state.activeChartTabId]: {
              ...current,
              selectedChannelIds,
              visibleChannelIds,
            },
          },
        });
      }),
      setVisibleChannelIds: visibleChannelIds => set(state => {
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        return withHistory(state, {
          visibleChannelIds,
          canvasViews: {
            ...state.canvasViews,
            [state.activeChartTabId]: {...current, visibleChannelIds},
          },
        });
      }),
      toggleVisibleChannel: (channelId, datasetId) => set(state => {
        const tabId = datasetId ? `dataset:${datasetId}` : state.activeChartTabId;
        const existing = state.canvasViews[tabId];
        const activeDatasetTab = state.chartTabs.find(tab => tab.id === state.activeChartTabId);
        const editingActive = !datasetId
          || (
            state.selectedDatasetId === datasetId
            && (
              activeDatasetTab?.kind === "dataset" && activeDatasetTab.datasetId === datasetId
              || activeDatasetTab?.kind === "live"
            )
          );
        const current = existing?.visibleChannelIds
          ?? (editingActive ? state.visibleChannelIds : []);
        const visibleChannelIds = current.includes(channelId)
          ? current.filter(id => id !== channelId)
          : [...current, channelId];
        const nextView = {
          ...(existing || emptyCanvasView({selectedDatasetId: datasetId})),
          selectedDatasetId: datasetId || existing?.selectedDatasetId,
          visibleChannelIds,
        };
        const canvasViews = {...state.canvasViews, [tabId]: nextView};
        if (!editingActive) return {canvasViews};
        return withHistory(state, {visibleChannelIds, canvasViews});
      }),
      setSelectedResultId: selectedResultId => set(state => {
        if (state.selectedResultId === selectedResultId) return state;
        const inspectorContext = selectedResultId ? "result" as const : "tool" as const;
        const activation = resolveActivation(inspectorContext);
        return {
          selectedResultId,
          inspectorContext,
          inspectorPane: activation.inspectorPane,
          bottomTab: activation.bottomTab,
        };
      }),
      setAnalysisRange: analysisRange => set(state => {
        const current = state.canvasViews[state.activeChartTabId] || emptyCanvasView();
        return withHistory(state, {
          analysisRange,
          canvasViews: {
            ...state.canvasViews,
            [state.activeChartTabId]: {...current, analysisRange},
          },
        });
      }),
      setQualityPolicyMode: qualityPolicyMode => set({qualityPolicyMode}),
      setComparison: comparison => set({comparison}),
      setSpectralColumn: spectralColumn => set(state => withHistory(state, {spectralColumn})),
      // Notices live in the bottom 运行消息 panel (not the top run-row). Callers that
      // should surface the tab (delete/import) pass focusMessages via setBottomTab.
      setMessage: message => set(state => (
        message ? {message, dockCollapsed: false} : {message}
      )),
      undo: () => {
        const state = get();
        const stepped = undoHistory(state.history, captureUndoable(state));
        if (!stepped) return false;
        set({
          ...applyUndoable(stepped.snapshot),
          history: stepped.history,
        });
        return true;
      },
      redo: () => {
        const state = get();
        const stepped = redoHistory(state.history, captureUndoable(state));
        if (!stepped) return false;
        set({
          ...applyUndoable(stepped.snapshot),
          history: stepped.history,
        });
        return true;
      },
      canUndo: () => get().history.past.length > 0,
      canRedo: () => get().history.future.length > 0,
    }),
    {
      name: "servobuddy.workbench.layout.v1",
      partialize: state => ({
        navWidth: state.navWidth,
        inspectorWidth: state.inspectorWidth,
        dockHeight: state.dockHeight,
        navCollapsed: state.navCollapsed,
        inspectorCollapsed: state.inspectorCollapsed,
        dockCollapsed: state.dockCollapsed,
        chartLayout: state.chartLayout,
        // Do not persist toolId — otherwise “当前：低通滤波” sticks across imports/reloads.
        qualityPolicyMode: state.qualityPolicyMode,
        spectralColumn: state.spectralColumn,
        favoriteToolIds: state.favoriteToolIds,
        unfavoriteToolIds: state.unfavoriteToolIds,
        recentToolIds: state.recentToolIds,
      }),
    },
  ),
);

/** Plot and artifact loads share the run-status line. Don't replace a run that is still current. */
export function noteBackgroundError(error: unknown, setMessage: (message: string) => void) {
  const current = useWorkspaceStore.getState().message;
  if (/运行中|分析完成|重新运行完成|派生数据已生成|计算完成|处理链完成/.test(current)) return;
  setMessage(error instanceof Error ? error.message : String(error));
}
