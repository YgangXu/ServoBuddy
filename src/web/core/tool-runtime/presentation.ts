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

/** Reject overlays across incompatible domains. */
export function isPresentationCompatible(
  mode: PresentationMode,
  inputDomain: "time" | "frequency" | "time_frequency" | "scalar",
  outputDomain: "time" | "frequency" | "time_frequency" | "scalar",
): boolean {
  if (mode === "metrics") return outputDomain === "scalar" || true;
  if (mode === "overlay") return inputDomain === outputDomain && outputDomain !== "scalar";
  if (mode === "stack") return inputDomain === "time" && outputDomain === "time";
  if (mode === "focus") return inputDomain !== outputDomain || outputDomain !== "time";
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
