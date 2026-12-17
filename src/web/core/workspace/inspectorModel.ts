/**
 * Context Inspector selection model (PRD §3.12.7 / §7.12.6.6).
 *
 * Core rule — selection drives everything:
 *   what is selected → which pane opens
 *                    → which parameters appear
 *                    → which data characteristics / provenance appear
 *
 * Right = property inspector (参数 / 图形 / 来源).
 * Bottom Result Inspector = analysis outputs. Center = charts.
 *
 * Do not scatter ad-hoc pane switches in UI handlers; use resolve* helpers.
 */

export type InspectorContext =
  | "tool"
  | "chart"
  | "data"
  | "derived"
  | "result";

export type InspectorPane = "params" | "chart" | "source";

export type ChartLayoutTemplate = "single" | "stack" | "split" | "grid";

export const INSPECTOR_PANES: ReadonlyArray<{id: InspectorPane; label: string}> = [
  {id: "params", label: "参数"},
  {id: "chart", label: "图形"},
  {id: "source", label: "来源"},
];

export const LAYOUT_LABELS: Record<ChartLayoutTemplate, string> = {
  single: "单图",
  stack: "上下分图",
  split: "左右分图",
  grid: "四宫格",
};

/**
 * What the right inspector should emphasize for a selection.
 * - params: algorithm / quality configuration for the active tool
 * - chart: display attributes of the selected chart
 * - source: provenance, data traits, analysis-record lineage
 */
export function defaultInspectorPane(context: InspectorContext): InspectorPane {
  if (context === "chart") return "chart";
  if (context === "data" || context === "derived" || context === "result") return "source";
  return "params";
}

/**
 * Resource-tree row → selection context.
 * Derived / result always expose 来源 (traits + lineage).
 * Raw dataset keeps 参数 while a tool is being configured.
 */
export function resolveResourceSelection(args: {
  kind: "dataset" | "derived_signal" | "analysis_result";
  toolId?: string;
}): InspectorContext {
  if (args.kind === "derived_signal") return "derived";
  if (args.kind === "analysis_result") return "result";
  return args.toolId ? "tool" : "data";
}

/**
 * Channel activation → selection context.
 * Same policy: derived → 来源; otherwise keep tool params when configuring.
 */
export function resolveChannelSelection(args: {
  isDerived: boolean;
  toolId?: string;
}): InspectorContext {
  if (args.isDerived) return "derived";
  return args.toolId ? "tool" : "data";
}

/** Whether 图形 pane should emphasize spectrum / chart-specific controls. */
export function chartPaneShowsSpectrum(args: {
  chartType?: string;
  analysisType?: string;
}): boolean {
  return args.chartType === "spectrum" || args.analysisType === "fft" || args.analysisType === "psd";
}

export interface ProvenanceNode {
  title: string;
  detail: string;
}

export interface DerivationSource {
  type?: string;
  operation?: string;
  derivation?: {
    operation?: string;
    parameters?: Record<string, unknown>;
    source_refs?: Array<{dataset_id: string; channel_id: string; channel_name?: string}>;
  };
}

/**
 * Compact vertical chain for 来源.
 * Only from recorded derivation metadata — never inferred from signal names alone.
 */
export function buildProvenanceChain(args: {
  source?: DerivationSource | null;
  outputLabel: string;
  rateHz?: number | null;
  operationLabel: (operation?: string | null) => string;
}): ProvenanceNode[] {
  const derivation = args.source?.derivation;
  const inputs = derivation?.source_refs?.length
    ? derivation.source_refs.map(ref => ref.channel_name || "上游通道").join(" · ")
    : "见父数据集";
  const params = derivation?.parameters
    ? Object.entries(derivation.parameters)
      .slice(0, 4)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(" · ")
    : "参数已冻结于派生记录";
  const output = args.outputLabel + (args.rateHz ? ` · ${args.rateHz} Hz` : "");
  return [
    {title: "原始输入", detail: inputs},
    {
      title: args.operationLabel(derivation?.operation || args.source?.operation),
      detail: params,
    },
    {title: "当前派生", detail: output},
  ];
}

/** Human label for the "当前对象" strip above the three panes. */
export function currentObjectLabel(args: {
  context: InspectorContext;
  toolName?: string;
  datasetLabel?: string;
  resultType?: string;
  channelNames?: string[];
  derivedOperationLabel?: string;
}): string {
  const channels = args.channelNames || [];
  if (args.context === "tool" && args.toolName) {
    return channels[0] ? `${args.toolName} · ${channels[0]}` : args.toolName;
  }
  if (args.context === "chart") return "当前图表";
  if (args.context === "derived") {
    const op = args.derivedOperationLabel || "派生";
    return args.datasetLabel ? `${op} · ${args.datasetLabel}` : op;
  }
  if (args.context === "data") return args.datasetLabel || "原始数据";
  if (args.context === "result" && args.resultType) return args.resultType;
  return "工作区";
}
