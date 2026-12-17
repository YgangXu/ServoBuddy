import {useCallback, useMemo, useState} from "react";
import {
  deriveBoardVisible,
  isCompositeRun,
  type WorkbenchCanvasMode,
} from "../canvasMode";

/** Owns observe / board / composite canvas interaction mode. */
export function useCanvasController(input: {
  live: boolean;
  hasInspection: boolean;
  hasParentPreview: boolean;
}) {
  const [mode, setMode] = useState<WorkbenchCanvasMode>("observe");

  const boardVisible = useMemo(
    () => deriveBoardVisible({
      mode,
      live: input.live,
      hasInspection: input.hasInspection,
      hasParentPreview: input.hasParentPreview,
    }),
    [input.hasInspection, input.hasParentPreview, input.live, mode],
  );

  const composite = boardVisible && isCompositeRun(mode);

  const exitComposite = useCallback(() => {
    setMode("observe");
  }, []);

  /** Keep the 4-panel board when picking a normal tool (legacy overviewMode=false). */
  const demoteToBoard = useCallback(() => {
    setMode(current => (current === "observe" ? "observe" : "board"));
  }, []);

  const enterComposite = useCallback(() => {
    setMode("composite");
  }, []);

  return {
    mode,
    setMode,
    boardVisible,
    composite,
    exitComposite,
    demoteToBoard,
    enterComposite,
  };
}
