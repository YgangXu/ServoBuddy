/**
 * Analysis Result Group model — canvas organization layer.
 *
 * Layers (must stay independent):
 *   Signal          — dataset channels
 *   Analysis Task   — tool + input roles + parameters
 *   Result Group    — one task's linked charts + metrics
 *   Workspace view  — 数据观察 | Result Group tabs
 *
 * Four rules:
 *   1. Raw observation allows multi-channel overlay on the live tab.
 *   2. Each analysis creates an independent result group (new/focused tab).
 *   3. Linked charts of one group stay together (Bode mag+phase, FFT amp+PSD).
 *   4. Different groups stay separate until the user explicitly compares them.
 *
 * Do not solve clutter by adding more grid templates — organize by group first.
 */

export type AnalysisGroupKind = "observe" | "result";

/** How charts inside one group are arranged. */
export type GroupChartLayout =
  | "overlay"       // multi-channel time observe
  | "single"        // one chart (Nyquist, scatter, metrics-focused)
  | "linked-stack"  // related charts sharing an axis (Bode, FFT amp+second)
  | "process-stack"; // before/after derived (transform)

export interface ChannelRole {
  role: "observe" | "input" | "output" | "x" | "y" | "primary" | "secondary";
  channelId: string;
  channelName?: string;
}

export interface AnalysisGroupMeta {
  kind: AnalysisGroupKind;
  analysisType?: string;
  layout: GroupChartLayout;
  label: string;
  roles?: ChannelRole[];
}

const TYPE_LABEL: Record<string, string> = {
  statistics: "基础统计",
  fft: "FFT",
  psd: "PSD",
  stft: "STFT",
  response: "Bode",
  scatter: "散点",
  compare: "比较",
  correlation: "相关",
  transient: "暂态",
  transform: "变换",
  workflow: "工作流",
};

export function analysisTypeLabel(analysisType?: string): string {
  if (!analysisType) return "分析";
  return TYPE_LABEL[analysisType] || analysisType;
}

/** Default in-group chart layout for an analysis type. */
export function defaultGroupLayout(
  analysisType?: string,
  view?: string,
): GroupChartLayout {
  if (!analysisType) return "overlay";
  if (analysisType === "response") {
    return view === "nyquist" ? "single" : "linked-stack";
  }
  if (analysisType === "fft" || analysisType === "psd") return "linked-stack";
  if (analysisType === "transform" || analysisType === "compare") return "process-stack";
  if (analysisType === "stft") return "single";
  if (analysisType === "scatter") return "single";
  if (analysisType === "statistics" || analysisType === "transient") return "single";
  return "single";
}

/** Tab / group title: "FFT · current_A", "Bode · cmd→speed". */
export function resultGroupLabel(args: {
  analysisType?: string;
  channelNames?: string[];
  roles?: ChannelRole[];
  view?: string;
}): string {
  const type = analysisTypeLabel(args.analysisType);
  if (args.analysisType === "response") {
    if (args.view === "nyquist") {
      const names = args.channelNames || [];
      return names.length >= 2 ? `Nyquist · ${names[0]}→${names[1]}` : "Nyquist";
    }
    const input = args.roles?.find(r => r.role === "input")?.channelName
      || args.channelNames?.[0];
    const output = args.roles?.find(r => r.role === "output")?.channelName
      || args.channelNames?.[1];
    if (input && output) return `Bode · ${input}→${output}`;
    return "Bode";
  }
  const names = args.channelNames || [];
  if (names.length === 1) return `${type} · ${names[0]}`;
  if (names.length >= 2) return `${type} · ${names[0]}+${names[1]}`;
  return type;
}

/**
 * Canvas content for the active workspace tab.
 * Observe never mixes result charts; a result group never dumps live overlays in.
 */
export function panelsForActiveGroup<T>(args: {
  kind: "live" | "result";
  observePanels: T[];
  resultPanels: T[];
  /** Transform/compare may embed process previews inside the result group. */
  processPanels?: T[];
  analysisType?: string;
}): T[] {
  if (args.kind === "live") return args.observePanels;
  const process = ["transform", "compare"].includes(args.analysisType || "")
    ? (args.processPanels || [])
    : [];
  if (process.length && args.resultPanels.length) return [...process, ...args.resultPanels];
  if (args.resultPanels.length) return args.resultPanels;
  return process;
}

const BINARY_OPS = new Set(["add", "subtract", "multiply", "divide"]);

/** Infer channel roles from ordered selection for the active tool. */
export function rolesForTool(
  backendTool: string | undefined,
  channels: Array<{channelId: string; channelName?: string}>,
  options?: {operation?: string; resource?: string; inputOrder?: string},
): ChannelRole[] {
  if (!channels.length) return [];
  if (backendTool === "response") {
    return [
      {role: "input", ...channels[0]},
      ...(channels[1] ? [{role: "output" as const, ...channels[1]}] : []),
    ];
  }
  if (backendTool === "scatter") {
    return [
      {role: "x", ...channels[0]},
      ...(channels[1] ? [{role: "y" as const, ...channels[1]}] : []),
    ];
  }
  const twoChannel = options?.resource === "two_uniform_time_signals"
    || BINARY_OPS.has(options?.operation || "")
    || backendTool === "compare"
    || backendTool === "correlation";
  if (twoChannel && channels.length >= 2) {
    const pair = options?.inputOrder === "yx" ? [channels[1], channels[0]] : [channels[0], channels[1]];
    return [
      {role: "x", ...pair[0]},
      {role: "y", ...pair[1]},
    ];
  }
  // Single-input tools run once per selected channel. Display checkboxes stay independent.
  return channels.map(channel => ({role: "primary" as const, ...channel}));
}
