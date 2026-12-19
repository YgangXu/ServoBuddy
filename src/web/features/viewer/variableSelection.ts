export interface ChannelDrag {source: string; ids: string[]}

export function selectVariables(order: string[], picked: string[], anchor: string | undefined,
  id: string, extend: boolean, toggle: boolean): string[] {
  const first = anchor === undefined ? -1 : order.indexOf(anchor);
  const last = order.indexOf(id);
  if (extend && first >= 0 && last >= 0) {
    const range = order.slice(Math.min(first,last), Math.max(first,last)+1);
    return toggle ? Array.from(new Set([...picked,...range])) : range;
  }
  if (!toggle) return [id];
  return picked.includes(id) ? picked.filter(key => key !== id) : [id,...picked];
}

export function moveVariables(order: string[], ids: string[], target: string): string[] {
  const selected = new Set(ids);
  if (selected.has(target) || !order.includes(target)) return order;
  const moving = order.filter(id => selected.has(id));
  const rest = order.filter(id => !selected.has(id));
  const after = order.indexOf(moving[0]) < order.indexOf(target);
  rest.splice(rest.indexOf(target) + Number(after), 0, ...moving);
  return rest;
}
