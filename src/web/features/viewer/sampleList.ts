import {typeSize} from "./postprocess";
import type {VariableConfig} from "./project";

export function foundAddress(item: {address:string; found?:boolean; config?: VariableConfig}) {
  if (item.config?.updateFromElf === false) {
    if (item.config.address) return item.config.address;
    if (item.address && item.address !== "—" && item.address !== "NOT FOUND!") return item.address;
    return "0x0";
  }
  if (item.found === false || !item.address || item.address === "—" || item.address === "NOT FOUND!") return "NOT FOUND!";
  return item.address;
}

export function probeSampleVars(
  rows: readonly {
    id: string; sourceId: string; name: string; original: string; address: string; type: string;
    found?: boolean; config: VariableConfig;
  }[],
  tree?: {activeGroup: string; groups: readonly {name: string; plots: readonly {
    visible: boolean; seriesIds: readonly string[] | null;
    options?: {mode?: string; xId?: string; curves?: readonly {id: string; hidden?: boolean}[]};
  }[]}[]},
  followIds: readonly string[] = [],
) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const chosen = new Map<string, {id:string; name:string; address:string; size:number; type:string}>();
  const consider = (row: (typeof rows)[number] | undefined) => {
    if (!row) return;
    const address = foundAddress(row);
    if (!/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(address)) return;
    const source = byId.get(row.sourceId) ?? row;
    if (chosen.has(source.id) || source.id.includes(",")) return;
    chosen.set(source.id, {
      id: source.id, name: source.name, address, size: typeSize(source.type), type: source.type,
    });
  };
  if (!tree) {
    for (const row of rows) consider(row);
  } else {
    const group = tree.groups.find(item => item.name === tree.activeGroup);
    for (const plot of group?.plots ?? []) {
      if (!plot.visible) continue;
      const ids = plot.seriesIds ?? followIds;
      const hidden = new Set((plot.options?.curves ?? []).filter(curve => curve.hidden).map(curve => curve.id));
      let visibleSeries = false;
      for (const id of ids) {
        if (hidden.has(id)) continue;
        consider(byId.get(id));
        visibleSeries = true;
      }
      if (visibleSeries && plot.options?.mode === "XY" && plot.options.xId) consider(byId.get(plot.options.xId));
    }
  }
  for (const row of rows) {
    const fractional = row.config.highLevel === "signed fixed point" || row.config.highLevel === "unsigned fixed point";
    const base = row.config.base;
    if (!fractional || !base || base === "1") continue;
    consider(rows.find(item => item.name === base || item.id === base || item.original === base));
  }
  return [...chosen.values()];
}
