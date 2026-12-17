/**
 * ServoBuddy four-layer data model (PRD §7.12.6.7 + analysis group rules).
 *
 *   L1 Dataset / Signal     — raw imported/recorded channels
 *   L2 Derived Signal       — filter / integral / math → new data asset
 *   L3 Analysis Result      — FFT / Bode / stats (does NOT create a Dataset)
 *   L4 Chart Group / Charts — workspace display of one result group
 *
 * Processing (L2) changes or creates data.
 * Analysis (L3) interprets data and produces charts + metrics.
 * Example: filter(speed) → speed_filtered (L2) → Bode(cmd, speed_filtered) (L3+L4).
 *
 * Never treat an FFT spectrum as a Derived Dataset.
 */

import type {DerivationSource, ProvenanceNode} from "./inspectorModel";
import {buildProvenanceChain} from "./inspectorModel";

export type DataLayer = "dataset" | "derived" | "analysis" | "chart";

export const DATA_LAYER_LABEL: Record<DataLayer, string> = {
  dataset: "原始数据",
  derived: "派生数据",
  analysis: "分析任务",
  chart: "结果展示",
};

export interface AnalysisSourceRef {
  dataset_id?: string;
  channel_id?: string;
  channel_name?: string;
  role?: string;
}

/** True when inspection is a derived asset (L2), not raw import. */
export function isDerivedInspection(source?: DerivationSource | null): boolean {
  return source?.type === "derived";
}

/**
 * Lineage for a selected derived signal (L1 → processing → L2).
 * Uses recorded derivation only — never invents steps from names.
 */
export function derivedLineage(args: {
  source?: DerivationSource | null;
  outputLabel: string;
  rateHz?: number | null;
  operationLabel: (operation?: string | null) => string;
}): ProvenanceNode[] {
  return buildProvenanceChain(args);
}

/**
 * Lineage when an analysis (L3) ran on channels that may themselves be derived (L2).
 * Appends the analysis task after any processing chain from the active inspection.
 */
export function analysisLineage(args: {
  analysisType: string;
  analysisLabel?: string;
  inputSummary: string;
  /** Active dataset inspection source — derived when Bode/FFT used filtered data. */
  inputSource?: DerivationSource | null;
  outputLabel?: string;
  rateHz?: number | null;
  operationLabel: (operation?: string | null) => string;
  resultCharts?: string[];
}): ProvenanceNode[] {
  const nodes: ProvenanceNode[] = [];
  if (isDerivedInspection(args.inputSource)) {
    nodes.push(...derivedLineage({
      source: args.inputSource,
      outputLabel: args.outputLabel || "派生输入",
      rateHz: args.rateHz,
      operationLabel: args.operationLabel,
    }));
  } else {
    nodes.push({
      title: "分析输入",
      detail: args.inputSummary || "原始通道",
    });
  }
  nodes.push({
    title: args.analysisLabel || args.analysisType,
    detail: args.inputSummary
      ? `输入：${args.inputSummary}`
      : "分析任务已完成",
  });
  if (args.resultCharts?.length) {
    nodes.push({
      title: "结果组图表",
      detail: args.resultCharts.join(" · "),
    });
  }
  return nodes;
}

/** Human chart list for common analysis types (L4 inside one result group). */
export function resultChartLabels(analysisType?: string, view?: string): string[] {
  if (analysisType === "response") {
    return view === "nyquist" ? ["Nyquist"] : ["幅频响应", "相频响应"];
  }
  if (analysisType === "fft" || analysisType === "psd") {
    return ["幅度谱", "频谱辅图"];
  }
  if (analysisType === "stft") return ["时频图"];
  if (analysisType === "scatter") return ["散点图"];
  if (analysisType === "transform") return ["处理前", "处理后"];
  if (analysisType === "statistics") return ["（指标为主）"];
  return [];
}

/** Summarize artifact sources for lineage / inspector. */
export function summarizeAnalysisSources(
  sources?: AnalysisSourceRef[] | null,
  roles?: Array<{role: string; label: string}>,
): string {
  if (roles?.length) {
    return roles.map(item => `${item.role}=${item.label}`).join(" · ");
  }
  if (!sources?.length) return "";
  return sources
    .map(source => source.channel_name || source.channel_id || "通道")
    .join(" · ");
}
