/** Shared analysis domain types for the React workbench (V1.14). */

export type PresentationMode = "overlay" | "stack" | "focus" | "grid" | "metrics";

export type ToolCategory =
  | "time"
  | "spectral"
  | "signal"
  | "timefreq"
  | "compare"
  | "system"
  | "mechanical"
  | "statistics"
  | "math"
  | "engineering"
  | "workflow"
  | "data";

export type ResourceKind = "dataset" | "derived_signal" | "analysis_result" | "view";

export interface QualityPolicy {
  include_codes: number[];
  exclude_codes: number[];
}

export interface SignalSelection {
  datasetId: string;
  manifestHash: string;
  channelId: string;
  label?: string;
  unit?: string | null;
  sourceType?: string;
}

export interface MetricEntry {
  name: string;
  value: number | string | null;
  unit?: string | null;
  defined?: boolean;
}

export interface AnalysisResultView {
  analysisResultId: string;
  analysisRunId?: string;
  analysisType: string;
  algorithmVersion?: string;
  metrics: MetricEntry[];
  tables: Array<Record<string, unknown>>;
  charts: ChartSpec[];
  derivedSignalRefs: string[];
  warnings: string[];
  presentationHint?: PresentationMode;
  provenance?: Record<string, unknown>;
  parameters?: Record<string, unknown>;
}

export interface ChartSpec {
  chartId: string;
  chartType: string;
  title?: string;
  resultRef?: string;
  sourceRefs?: string[];
  seriesRefs?: string[];
  xLabel?: string;
  yLabel?: string;
  unit?: string | null;
}

export interface ResourceNode {
  id: string;
  kind: ResourceKind;
  label: string;
  meta?: string;
  children?: ResourceNode[];
  payload?: Record<string, unknown>;
}
