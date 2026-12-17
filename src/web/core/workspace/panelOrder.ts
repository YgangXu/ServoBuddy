/** Pure helpers for Chart Workspace panel ordering (View chrome only). */

export function reorderIds(ids: string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return ids;
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from < 0 || to < 0) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, fromId);
  return next;
}

export function moveId(ids: string[], panelId: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(panelId);
  if (index < 0) return ids;
  const target = index + delta;
  if (target < 0 || target >= ids.length) return ids;
  return reorderIds(ids, panelId, ids[target]);
}

export function applyPanelOrder<T extends {id: string}>(panels: T[], order: string[]): T[] {
  if (!order.length) return panels;
  const byId = new Map(panels.map(panel => [panel.id, panel]));
  const sorted: T[] = [];
  for (const id of order) {
    const panel = byId.get(id);
    if (panel) {
      sorted.push(panel);
      byId.delete(id);
    }
  }
  for (const panel of byId.values()) sorted.push(panel);
  return sorted;
}
