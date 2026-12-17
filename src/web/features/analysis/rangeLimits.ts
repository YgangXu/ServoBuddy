/** Analysis-range limits and quality-policy helpers (classic range.js / tools.js). */

import type {QualityPolicyMode} from "@/core/workspace/store";

export type {QualityPolicyMode};

export interface QualityPolicyBody {
  include_codes: number[];
  exclude_codes: number[];
}

export interface SampleSpan {
  first: number;
  end: number;
}

/** Classic toolLimit: FFT 8192, otherwise 32768. */
export function toolLimit(toolId?: string): number {
  const id = toolId || "";
  if (id === "fft" || id.includes(".fft") || id.endsWith("/fft")) return 8192;
  return 32768;
}

export function qualityPolicyBody(mode: QualityPolicyMode): QualityPolicyBody {
  return mode === "valid_saturated"
    ? {include_codes: [0, 2], exclude_codes: [1, 3, 4]}
    : {include_codes: [0], exclude_codes: [1, 2, 3, 4]};
}

export function clampAnalysisRange(
  first: number,
  count: number,
  span: SampleSpan,
  limit: number,
): {first: number; count: number} {
  const maxFirst = Math.max(span.first, span.end - 1);
  const clampedFirst = Math.min(Math.max(Math.round(first), span.first), maxFirst);
  const maxCount = Math.max(1, Math.min(limit, span.end - clampedFirst));
  const clampedCount = Math.min(Math.max(Math.round(count), 1), maxCount);
  return {first: clampedFirst, count: clampedCount};
}

/** Full dataset span capped by the active tool limit (classic openDataset / 全部样本). */
export function fullRangeForTool(span: SampleSpan, toolId?: string): {first: number; count: number} {
  const available = Math.max(1, span.end - span.first);
  return {
    first: span.first,
    count: Math.min(toolLimit(toolId), available),
  };
}

export function formatRangeHint(
  first: number,
  count: number,
  span: SampleSpan | null,
  timeBase?: {t0_ns: number; period_ns: number},
  limit?: number,
): string {
  if (!span) return "打开数据集后自动选择全部样本。";
  const total = span.end - span.first;
  const capped = limit != null && count === limit && count < span.end - first
    ? ` · 当前工具单次最多 ${limit} 样本`
    : "";
  if (timeBase) {
    const seconds = (index: number) => {
      const value = (timeBase.t0_ns + index * timeBase.period_ns) / 1e9;
      return `${Number(value.toFixed(6))} s`;
    };
    return `${seconds(first)} – ${seconds(first + count - 1)} · ${count} / ${total} 样本${capped}`;
  }
  return `${count} / ${total} 样本${capped}`;
}
