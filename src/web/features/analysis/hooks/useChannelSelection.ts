/**
 * Channel selection / activation policy for the workbench resource tree.
 * Kept as a pure helper so AnalysisWorkbench does not own the selection rules inline.
 */

export function nextChannelSelection(input: {
  current: string[];
  channelId: string;
  multi: boolean;
}): string[] {
  const {current, channelId, multi} = input;
  if (multi) {
    return current.includes(channelId)
      ? current.filter(id => id !== channelId)
      : [...current, channelId];
  }
  // Light-blue selected row: click again clears analysis selection.
  if (current.length === 1 && current[0] === channelId) return [];
  return [channelId];
}
