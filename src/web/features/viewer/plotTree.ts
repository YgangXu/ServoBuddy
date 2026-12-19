/** MCUViewer 1.1.0 plot groups. Names are unique and listed in std::map order. */

import type {Options} from "./plotData";

export interface ViewerPlot {
  /** Explicit membership of a named plot in multiple groups. */
  shared?: true;
  options?: Options;
  position?: number;
  stackWeight?: number;
  rowWeight?: number;
  box?: {x:number; y:number; w:number; h:number};
  name: string;
  visible: boolean;
  /** Null follows the live visible channels. A list is this plot's own series. */
  seriesIds: readonly string[] | null;
}

export interface ViewerGroup {
  name: string;
  plots: ViewerPlot[];
}

export interface PlotTree {
  groups: ViewerGroup[];
  activeGroup: string;
  selectedPlot: string;
}

export function initialPlotTree(): PlotTree {
  return {
    groups: [{name: "new group0", plots: [{name: "new plot0", visible: true, seriesIds: null}]}],
    activeGroup: "new group0",
    selectedPlot: "new plot0",
  };
}

function byName<T extends {name: string}>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

function nextName(prefix: string, taken: ReadonlySet<string>): string {
  let index = 0;
  while (taken.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function plotNames(tree: PlotTree): Set<string> {
  return new Set(tree.groups.flatMap(group => group.plots.map(plot => plot.name)));
}

export function orderedGroups(tree: PlotTree): ViewerGroup[] {
  return byName(tree.groups).map(group => ({...group, plots: byName(group.plots)}));
}

export function activePlots(tree: PlotTree): ViewerPlot[] {
  const group = tree.groups.find(item => item.name === tree.activeGroup);
  return byName(group?.plots ?? []);
}

export function visiblePlots(tree: PlotTree): ViewerPlot[] {
  return activePlots(tree).filter(plot => plot.visible);
}

export function addPlot(tree: PlotTree, groupName = tree.activeGroup): PlotTree {
  const name = nextName("new plot", plotNames(tree));
  const groups = tree.groups.map(group => (
    group.name === groupName
      ? {...group, plots: [...group.plots, {name, visible: true, seriesIds: []}]}
      : group
  ));
  return {...tree, groups, activeGroup: groupName, selectedPlot: name};
}

export function addGroup(tree: PlotTree): PlotTree {
  const name = nextName("new group", new Set(tree.groups.map(group => group.name)));
  return {
    ...tree,
    groups: [...tree.groups, {name, plots: []}],
    activeGroup: name,
    selectedPlot: "",
  };
}

export function selectGroup(tree: PlotTree, name: string): PlotTree {
  const plots = tree.groups.find(group => group.name === name)?.plots;
  if (!plots) return tree;
  if (tree.activeGroup === name && plots.some(plot => plot.name === tree.selectedPlot)) return tree;
  return {...tree, activeGroup: name, selectedPlot: firstPlot(tree.groups, name)};
}

export function plotInGroup(tree: PlotTree, name: string, group = tree.activeGroup) {
  return tree.groups.find(g => g.name === group)?.plots.find(p => p.name === name);
}

export function selectPlot(tree: PlotTree, name: string, group = tree.activeGroup): PlotTree {
  const owner = plotInGroup(tree,name,group) ? group :
    tree.groups.find(g=>g.plots.some(p=>p.name===name))?.name;
  return owner ? {...tree, activeGroup:owner, selectedPlot:name} : tree;
}

export function sharePlot(tree: PlotTree, name: string, target: string): PlotTree {
  const source = tree.groups.flatMap(g=>g.plots).find(p=>p.name===name);
  if (!source || !tree.groups.some(g=>g.name===target) || plotInGroup(tree,name,target)) return tree;
  const member:ViewerPlot = {name,shared:true,visible:true,options:source.options,seriesIds:source.seriesIds};
  return {...tree, activeGroup:target, selectedPlot:name, groups:tree.groups.map(g => {
    if (g.name === target) return {...g,plots:[...g.plots,member]};
    return {...g,plots:g.plots.map(p=>p.name===name ? {...p,shared:true as const} : p)};
  })};
}

function normalizeMembership(groups: ViewerGroup[]):ViewerGroup[] {
  const counts = new Map<string,number>();
  for (const g of groups) for (const p of g.plots) counts.set(p.name,(counts.get(p.name) ?? 0)+1);
  return groups.map(g=>({...g,plots:g.plots.map(p=>{
    if (!p.shared || counts.get(p.name)!==1) return p;
    const {shared,...single}=p;
    return single;
  })}));
}

export function setPlotVisible(tree: PlotTree, name: string, visible: boolean, group=tree.activeGroup): PlotTree {
  return {...tree, groups:tree.groups.map(g=>g.name!==group ? g : {
    ...g,plots:g.plots.map(p=>p.name===name ? {...p,visible} : p),
  })};
}

function firstPlot(groups: readonly ViewerGroup[], groupName: string): string {
  const group = groups.find(item => item.name === groupName);
  const plots = byName(group?.plots ?? []);
  return (plots.find(plot => plot.visible) ?? plots[0])?.name ?? "";
}

export function deletePlot(tree: PlotTree, name: string): PlotTree {
  if (!plotInGroup(tree,name)) return tree;
  const groups = normalizeMembership(tree.groups.map(group => group.name !== tree.activeGroup ? group : ({
    ...group, plots:group.plots.filter(plot=>plot.name!==name),
  })));
  const selectedPlot = tree.selectedPlot === name ? firstPlot(groups, tree.activeGroup) : tree.selectedPlot;
  return {...tree, groups, selectedPlot};
}

export function renamePlot(tree: PlotTree, oldName: string, newName: string): {tree: PlotTree; error: string | null} {
  if (!tree.groups.some(group => group.plots.some(plot => plot.name === oldName))) {
    return {tree, error: null};
  }
  if (!newName || newName === oldName) return {tree, error: null};
  if (plotNames(tree).has(newName)) return {tree, error: "Plot already exists!"};
  return {
    error: null,
    tree: {
      ...tree,
      selectedPlot: tree.selectedPlot === oldName ? newName : tree.selectedPlot,
      groups: tree.groups.map(group => ({
        ...group,
        plots: group.plots.map(plot => (plot.name === oldName ? {...plot, name: newName} : plot)),
      })),
    },
  };
}

export function renameGroup(tree: PlotTree, oldName: string, newName: string): {tree: PlotTree; error: string | null} {
  if (!tree.groups.some(group => group.name === oldName)) return {tree, error: null};
  if (!newName || newName === oldName) return {tree, error: null};
  if (tree.groups.some(group => group.name === newName)) {
    return {tree, error: "Group already exists!"};
  }
  return {
    error: null,
    tree: {
      ...tree,
      activeGroup: tree.activeGroup === oldName ? newName : tree.activeGroup,
      groups: tree.groups.map(group => (group.name === oldName ? {...group, name: newName} : group)),
    },
  };
}

export function addSeries(
  tree: PlotTree,
  plotName: string,
  channelId: string,
  followIds: readonly string[] = [],
): PlotTree {
  return addChannels(tree, plotName, [channelId], followIds);
}

export function addChannels(tree: PlotTree, plotName: string, ids: readonly string[], followIds: readonly string[]): PlotTree {
  const additions = ids.filter(Boolean);
  if (!additions.length) return tree;
  return {...tree, groups:tree.groups.map(group => ({
    ...group, plots:group.plots.map(plot => {
      if (plot.name !== plotName) return plot;
      const seriesIds = Array.from(new Set([...(plot.seriesIds ?? followIds), ...additions]));
      return {...plot, seriesIds};
    }),
  }))};
}

export function removeSeries(
  tree: PlotTree,
  plotName: string,
  channelId: string,
  followIds: readonly string[] = [],
): PlotTree {
  return {
    ...tree,
    groups: tree.groups.map(group => ({
      ...group,
      plots: group.plots.map(plot => {
        if (plot.name !== plotName) return plot;
        const current = plot.seriesIds == null ? [...followIds] : [...plot.seriesIds];
        return {...plot, seriesIds: current.filter(id => id !== channelId)};
      }),
    })),
  };
}

export function deleteGroup(tree: PlotTree, name: string): PlotTree {
  let groups = normalizeMembership(tree.groups.filter(group => group.name !== name));
  if (groups.length === 0) groups = [{name: "new group0", plots: []}];
  const activeGroup = tree.activeGroup === name ? byName(groups)[0].name : tree.activeGroup;
  const selectedStillThere = groups.some(group => group.name === activeGroup && group.plots.some(plot => plot.name === tree.selectedPlot));
  const selectedPlot = selectedStillThere ? tree.selectedPlot : firstPlot(groups, activeGroup);
  return {...tree, groups, activeGroup, selectedPlot};
}

// Filter the same display frame independently for each plot. An empty list
// is an explicit selection, while null follows the variable checkboxes.
export function seriesForPlot<T extends {channelId?: string}>(
  plot: ViewerPlot,
  series: readonly T[],
  visibleIds: readonly string[],
): T[] {
  const ids = new Set(plot.seriesIds ?? visibleIds);
  return series.filter(item => item.channelId != null && ids.has(item.channelId));
}

export function updatePlot(tree: PlotTree, name: string, change: Partial<Pick<ViewerPlot,"box"|"options">>): PlotTree {
  return {...tree, groups:tree.groups.map(g => ({...g, plots:g.plots.map(p =>
    p.name !== name ? p : g.name === tree.activeGroup ? {...p,...change} :
      change.options !== undefined ? {...p,options:change.options} : p)}))};
}

export function duplicatePlot(tree: PlotTree, name: string): PlotTree {
  const source = plotInGroup(tree,name);
  if (!source) return tree;
  const target = addPlot(selectPlot(tree, name));
  const box = source.box;
  return {...target, groups:target.groups.map(g => ({...g, plots:g.plots.map(p =>
    p.name !== target.selectedPlot ? p : {...source, shared:undefined, position:undefined, name:p.name, visible:true,
      box:box && {...box,x:box.x+24,y:box.y+24}})}))};
}


/** Canvas order is independent of the alphabetic navigator. */
function canvasOrder(a: ViewerPlot, b: ViewerPlot) {
  if (a.position !== undefined || b.position !== undefined) {
    return (a.position ?? Infinity) - (b.position ?? Infinity);
  }
  return Number(b.options?.mode === "Table") - Number(a.options?.mode === "Table");
}

export function canvasPlots(tree: PlotTree): ViewerPlot[] {
  return visiblePlots(tree).sort(canvasOrder);
}

export function reorderPlots(tree: PlotTree, from: string, to: string): PlotTree {
  const plots = canvasPlots(tree);
  const source = plots.findIndex(p => p.name === from);
  const target = plots.findIndex(p => p.name === to);
  if (source < 0 || target < 0 || source === target) return tree;
  // Keep hidden plots in their slots when visible tiles change places.
  const order = activePlots(tree).sort(canvasOrder);
  plots.splice(target, 0, ...plots.splice(source, 1));
  let next = 0;
  const positions = new Map(order.map((p,i) => [p.visible ? plots[next++].name : p.name, i]));
  return {...tree, selectedPlot:from, groups:tree.groups.map(group =>
    group.name !== tree.activeGroup ? group : {...group, plots:group.plots.map(p =>
      ({...p, position:positions.get(p.name)}))})};
}

export type SplitKey = "stackWeight" | "rowWeight";

export function resizePlots(tree: PlotTree, key: SplitKey, sizes: ReadonlyMap<string,number>): PlotTree {
  return {...tree, groups:tree.groups.map(group => group.name !== tree.activeGroup ? group :
    {...group, plots:group.plots.map(p => sizes.has(p.name) ? {...p,[key]:sizes.get(p.name)} : p)})};
}
