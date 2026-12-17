/**
 * Canvas interaction mode — replaces overlapping overviewMode/gridRequested flags.
 *
 * - observe: normal dataset observe canvas
 * - board: 综合分析 4-panel grid visible; tool Run uses the selected analysis tool
 * - composite: same grid; Run drives all board cells (综合分析 batch)
 */

export type WorkbenchCanvasMode = "observe" | "board" | "composite";

export function deriveBoardVisible(input: {
  mode: WorkbenchCanvasMode;
  live: boolean;
  hasInspection: boolean;
  hasParentPreview: boolean;
}): boolean {
  return input.mode !== "observe"
    && input.live
    && input.hasInspection
    && !input.hasParentPreview;
}

export function isCompositeRun(mode: WorkbenchCanvasMode): boolean {
  return mode === "composite";
}
