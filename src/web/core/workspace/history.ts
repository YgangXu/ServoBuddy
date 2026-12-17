/** Pure undo/redo helpers for View-scoped workbench chrome (not AnalysisResult). */

export type UndoableSnapshot = {
  presentationOverride?: string;
  chartLayout: string;
  analysisRange: {first: number; count: number};
  selectedChannelIds: string[];
  visibleChannelIds: string[];
  spectralColumn: number;
  parameterDraft: Record<string, unknown>;
};

export type HistoryState = {
  past: UndoableSnapshot[];
  future: UndoableSnapshot[];
};

export const HISTORY_LIMIT = 40;

export function snapshotsEqual(a: UndoableSnapshot, b: UndoableSnapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function pushHistory(
  history: HistoryState,
  previous: UndoableSnapshot,
  next: UndoableSnapshot,
): HistoryState {
  if (snapshotsEqual(previous, next)) return history;
  return {
    past: [...history.past, previous].slice(-HISTORY_LIMIT),
    future: [],
  };
}

export function undoHistory(
  history: HistoryState,
  current: UndoableSnapshot,
): {history: HistoryState; snapshot: UndoableSnapshot} | null {
  if (!history.past.length) return null;
  const snapshot = history.past[history.past.length - 1];
  return {
    snapshot,
    history: {
      past: history.past.slice(0, -1),
      future: [current, ...history.future].slice(0, HISTORY_LIMIT),
    },
  };
}

export function redoHistory(
  history: HistoryState,
  current: UndoableSnapshot,
): {history: HistoryState; snapshot: UndoableSnapshot} | null {
  if (!history.future.length) return null;
  const snapshot = history.future[0];
  return {
    snapshot,
    history: {
      past: [...history.past, current].slice(-HISTORY_LIMIT),
      future: history.future.slice(1),
    },
  };
}
