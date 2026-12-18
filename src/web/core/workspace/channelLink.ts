/**
 * Channel ↔ chart linkage states (must stay independent):
 *   visibleIds   — drawn on the observe chart (勾选显隐)
 *   selectedIds  — analysis inputs, ordered (点击名称 / Ctrl 多选)
 *   focusedId    — highlight target (defaults to selectedIds[0])
 *
 * A channel may be selected but hidden, or visible but not an analysis input.
 */

export interface ChannelLinkState {
  visibleIds: string[];
  selectedIds: string[];
  focusedId?: string;
}

export function focusedChannelId(state: Pick<ChannelLinkState, "selectedIds" | "focusedId">): string | undefined {
  return state.focusedId || state.selectedIds[0];
}

/**
 * Click a channel name: analysis selection only.
 * A second plain click clears it. Ctrl/⌘ toggles one id in the set.
 * The observe-chart checkbox is a different state and stays as it was.
 */
export function selectChannel(
  state: ChannelLinkState,
  channelId: string,
  multi: boolean,
): ChannelLinkState {
  let selectedIds: string[];
  if (multi) {
    selectedIds = state.selectedIds.includes(channelId)
      ? state.selectedIds.filter(id => id !== channelId)
      : [...state.selectedIds, channelId];
  } else if (state.selectedIds.length === 1 && state.selectedIds[0] === channelId) {
    selectedIds = [];
  } else {
    selectedIds = [channelId];
  }
  return {
    visibleIds: state.visibleIds,
    selectedIds,
    focusedId: selectedIds[0],
  };
}

/** Checkbox: toggle observe-chart visibility without changing analysis selection. */
export function toggleChannelVisible(
  state: ChannelLinkState,
  channelId: string,
): ChannelLinkState {
  const visibleIds = state.visibleIds.includes(channelId)
    ? state.visibleIds.filter(id => id !== channelId)
    : [...state.visibleIds, channelId];
  return {...state, visibleIds};
}

/** Force a channel onto the observe chart (e.g. after transform). */
export function ensureChannelVisible(
  state: ChannelLinkState,
  channelId: string,
): ChannelLinkState {
  if (state.visibleIds.includes(channelId)) return state;
  return {...state, visibleIds: [...state.visibleIds, channelId]};
}

/** Dim non-focused series for channel↔curve highlight. */
export function applyFocusHighlight<T extends {color: string; channelId?: string}>(
  series: T[],
  focusedId?: string,
): T[] {
  if (!focusedId || series.length < 2) return series;
  return series.map(item => {
    if (!item.channelId || item.channelId === focusedId) return item;
    const color = item.color.length === 7 ? `${item.color}59` : item.color;
    return {...item, color};
  });
}
