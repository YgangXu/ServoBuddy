/** Workspace / UI state owned by Zustand (not server authority). */

import {create} from "zustand";
import {persist} from "zustand/middleware";
import type {PresentationMode} from "@/shared/types/analysis";

export type QualityPolicyMode = "valid" | "valid_saturated";

export type InspectorContext =
  | "tool"
  | "chart"
  | "data"
  | "derived"
  | "result";

export type ChartLayoutTemplate = "single" | "stack" | "split" | "grid";

export interface WorkspaceState {
  toolId: string;
  toolQuery: string;
  parameterDraft: Record<string, unknown>;
  presentationOverride?: PresentationMode;
  inspectorContext: InspectorContext;
  leftTab: "resources" | "history";
  bottomTab: "results" | "features" | "samples" | "dataset" | "messages";
  navWidth: number;
  inspectorWidth: number;
  dockHeight: number;
  chartLayout: ChartLayoutTemplate;
  selectedDatasetId?: string;
  selectedChannelIds: string[];
  selectedResultId?: string;
  analysisRange: {first: number; count: number};
  qualityPolicy: QualityPolicyMode;
  message: string;
  setToolId: (toolId: string) => void;
  setToolQuery: (query: string) => void;
  setParameterDraft: (draft: Record<string, unknown>) => void;
  patchParameterDraft: (patch: Record<string, unknown>) => void;
  setPresentationOverride: (mode?: PresentationMode) => void;
  setInspectorContext: (context: InspectorContext) => void;
  setLeftTab: (tab: "resources" | "history") => void;
  setBottomTab: (tab: WorkspaceState["bottomTab"]) => void;
  setSizes: (sizes: Partial<Pick<WorkspaceState, "navWidth" | "inspectorWidth" | "dockHeight">>) => void;
  setChartLayout: (layout: ChartLayoutTemplate) => void;
  setSelectedDatasetId: (id?: string) => void;
  setSelectedChannelIds: (ids: string[]) => void;
  setSelectedResultId: (id?: string) => void;
  setAnalysisRange: (range: {first: number; count: number}) => void;
  setQualityPolicy: (mode: QualityPolicyMode) => void;
  setMessage: (message: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    set => ({
      toolId: "analysis.statistics",
      toolQuery: "",
      parameterDraft: {},
      presentationOverride: undefined,
      inspectorContext: "tool",
      leftTab: "resources",
      bottomTab: "results",
      navWidth: 260,
      inspectorWidth: 300,
      dockHeight: 220,
      chartLayout: "single",
      selectedChannelIds: [],
      analysisRange: {first: 0, count: 2048},
      qualityPolicy: "valid",
      message: "",
      setToolId: toolId => set({toolId, inspectorContext: "tool"}),
      setToolQuery: toolQuery => set({toolQuery}),
      setParameterDraft: parameterDraft => set({parameterDraft}),
      patchParameterDraft: patch => set(state => ({
        parameterDraft: {...state.parameterDraft, ...patch},
      })),
      setPresentationOverride: presentationOverride => set({presentationOverride}),
      setInspectorContext: inspectorContext => set({inspectorContext}),
      setLeftTab: leftTab => set({leftTab}),
      setBottomTab: bottomTab => set({bottomTab}),
      setSizes: sizes => set(sizes),
      setChartLayout: chartLayout => set({chartLayout}),
      setSelectedDatasetId: selectedDatasetId => set({selectedDatasetId}),
      setSelectedChannelIds: selectedChannelIds => set({selectedChannelIds}),
      setSelectedResultId: selectedResultId => set({
        selectedResultId,
        inspectorContext: selectedResultId ? "result" : "tool",
        bottomTab: "results",
      }),
      setAnalysisRange: analysisRange => set({analysisRange}),
      setQualityPolicy: qualityPolicy => set({qualityPolicy}),
      setMessage: message => set({message}),
    }),
    {
      name: "servobuddy.workbench.layout.v1",
      partialize: state => ({
        navWidth: state.navWidth,
        inspectorWidth: state.inspectorWidth,
        dockHeight: state.dockHeight,
        chartLayout: state.chartLayout,
        toolId: state.toolId,
        qualityPolicy: state.qualityPolicy,
      }),
    },
  ),
);
