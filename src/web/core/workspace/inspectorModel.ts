/**
 * Context-driven workbench model (PRD §3.12.7 / §7.12.6.6).
 *
 * Core principle (ServoBuddy UI):
 *   选择驱动功能激活 → 功能驱动参数展示 → 分析结果驱动指标展示
 *
 * Three coordinated states — never collapse into one:
 *   1. Selection  — which object is under inspection right now
 *   2. Activation — which capabilities that selection unlocks
 *   3. Display    — which charts / result tabs remain on the canvas
 *
 * Selection and activation must not wipe unrelated display
 * (open chart tabs, prior AnalysisResult views stay until closed).
 *
 * Right = property inspector (参数 / 图形 / 来源).
 * Bottom = Result Inspector (指标 / 数据 / 消息).
 * Center = Chart Workspace.
 *
 * Callers: use resolve* helpers — do not invent ad-hoc pane switches.
 */

export type InspectorContext =
  | "tool"
  | "chart"
  | "data"
  | "derived"
  | "result";

export type InspectorPane = "params" | "chart" | "source";

export type ChartLayoutTemplate = "single" | "stack" | "split" | "grid";

/** What the bottom dock emphasizes for a selection (activation, not display wipe). */
export type BottomEmphasis = "metrics" | "data" | "messages";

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
 * Activation map: selection → which inspector / dock surfaces light up.
 * Does not describe canvas display — that is independent chart-tab state.
 */
export interface WorkbenchActivation {
  /** Right inspector default pane. */
  inspectorPane: InspectorPane;
  /** Bottom dock preferred tab. */
  bottomTab: BottomEmphasis;
  /** Short capability label for UI affordances. */
  capability: string;
}

export function resolveActivation(context: InspectorContext): WorkbenchActivation {
  switch (context) {
    case "tool":
      return {inspectorPane: "params", bottomTab: "metrics", capability: "工具参数与运行"};
    case "chart":
      return {inspectorPane: "chart", bottomTab: "metrics", capability: "图形属性"};
    case "derived":
      return {inspectorPane: "source", bottomTab: "data", capability: "处理参数与来源"};
    case "result":
      return {inspectorPane: "source", bottomTab: "metrics", capability: "结果追溯"};
    case "data":
    default:
      return {inspectorPane: "source", bottomTab: "data", capability: "数据属性"};
  }
}

/** @deprecated Prefer resolveActivation(context).inspectorPane */
export function defaultInspectorPane(context: InspectorContext): InspectorPane {
  return resolveActivation(context).inspectorPane;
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
 * Channel pick → selection context.
 * Same policy: derived → 来源; otherwise keep tool params when configuring.
 * Must not force-clear chart tabs or result views.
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
    details?: {parents?: Array<{channel_id?: string; channel_name?: string}>};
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
  const namedParents = derivation?.details?.parents?.filter(parent => parent.channel_name);
  const inputs = namedParents?.length
    ? namedParents.map(parent => parent.channel_name).join(" · ")
    : derivation?.source_refs?.length
      ? derivation.source_refs.map(ref => ref.channel_name || "上游通道").join(" · ")
      : "见父数据集";
  const PARAM_LABEL: Record<string, string> = {
    cutoff_hz: "截止频率",
    order: "阶数",
    family: "滤波器族",
    kind: "类型",
    method: "方法",
    initial: "初值",
  };
  const params = derivation?.parameters
    ? Object.entries(derivation.parameters)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .slice(0, 5)
      .map(([key, value]) => `${PARAM_LABEL[key] || key}=${String(value)}`)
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
