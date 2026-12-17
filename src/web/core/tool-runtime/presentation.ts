/** Presentation-mode routing for analysis outputs (V1.14 §7.12.6.4). */

import type {PresentationMode} from "@/shared/types/analysis";

export interface PresentationPolicy {
  defaultLayout: PresentationMode;
  chartType?: string;
  metricsPanel: boolean;
  createDerivedSignal: boolean;
  /** Modes the user may pick when data types are compatible. */
  allowedOverrides: PresentationMode[];
}

export const PRESENTATION_LABEL: Record<PresentationMode, string> = {
  overlay: "原图叠加",
  stack: "上下分图",
  focus: "主图切换",
  grid: "多图组合",
  metrics: "仅计算指标",
};

export type ChartLayoutTemplate = "single" | "stack" | "split" | "grid";

/** Reject overlays across incompatible domains. */
export function isPresentationCompatible(
  mode: PresentationMode,
  inputDomain: "time" | "frequency" | "time_frequency" | "scalar",
  outputDomain: "time" | "frequency" | "time_frequency" | "scalar",
): boolean {
  if (mode === "metrics") return true;
  if (mode === "overlay") return inputDomain === outputDomain && outputDomain !== "scalar";
  if (mode === "stack") {
    // Stack compares related views; prefer time-domain pairs, but allow time→result
    // when the tool explicitly lists stack in allowedOverrides (validated upstream).
    return outputDomain === "time" || inputDomain === "time";
  }
  if (mode === "focus") return outputDomain !== "scalar";
  if (mode === "grid") return outputDomain !== "scalar";
  return false;
}

export function resolvePresentation(
  policy: PresentationPolicy,
  override: PresentationMode | undefined,
  inputDomain: "time" | "frequency" | "time_frequency" | "scalar",
  outputDomain: "time" | "frequency" | "time_frequency" | "scalar",
): PresentationMode {
  const candidate = override && policy.allowedOverrides.includes(override)
    ? override
    : policy.defaultLayout;
  if (isPresentationCompatible(candidate, inputDomain, outputDomain)) return candidate;
  return policy.defaultLayout;
}

/** Map a presentation mode to the canvas grid template. */
export function chartLayoutForMode(mode: PresentationMode): ChartLayoutTemplate {
  if (mode === "grid") return "grid";
  if (mode === "stack" || mode === "focus") return "stack";
  if (mode === "overlay" || mode === "metrics") return "single";
  return "single";
}

export type PanelLike = {
  id: string;
  kind: string;
};

/**
 * Compose time/result panels according to the five presentation modes.
 * Overlay merges compatible waveform series into the first time panel when possible.
 */
export function composeWorkbenchPanels<T extends {
  id: string;
  kind: "waveform" | "spectrogram" | string;
  title: string;
  series?: Array<{color: string; name?: string; points: unknown[]}>;
  frame?: unknown;
}>(
  mode: PresentationMode,
  timePanels: T[],
  resultPanels: T[],
): T[] {
  if (mode === "metrics") return timePanels;
  if (!resultPanels.length) return timePanels;

  if (mode === "overlay") {
    const base = timePanels[0];
    const overlayable = resultPanels.filter(panel => panel.kind === "waveform" && panel.series?.length);
    if (base?.kind === "waveform" && base.series && overlayable.length) {
      const mergedSeries = [
        ...base.series,
        ...overlayable.flatMap(panel => (panel.series || []).map(series => ({
          ...series,
          name: series.name || panel.title,
        }))),
      ];
      return [{
        ...base,
        id: "overlay",
        title: `叠加 · ${[base.title, ...overlayable.map(panel => panel.title)].join(" + ")}`,
        series: mergedSeries,
      }, ...timePanels.slice(1)];
    }
    // Incompatible result domains fall back to focus ordering.
    return [...resultPanels, ...timePanels];
  }

  if (mode === "focus" || mode === "grid") {
    return [...resultPanels, ...timePanels];
  }

  // stack: prefer process-before/after ordering when parent+derived time panels exist
  return [...timePanels, ...resultPanels];
}

export function clampNavWidth(px: number): number {
  return Math.min(360, Math.max(160, Math.round(px)));
}

export function clampInspectorWidth(px: number): number {
  return Math.min(420, Math.max(200, Math.round(px)));
}

export function clampDockHeight(px: number): number {
  return Math.min(420, Math.max(120, Math.round(px)));
}
