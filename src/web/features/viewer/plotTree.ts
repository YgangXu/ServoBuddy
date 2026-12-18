/** MCUViewer 1.1.0 plot groups. Names are unique and listed in std::map order. */

export interface ViewerPlot {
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
  };
}

export function selectGroup(tree: PlotTree, name: string): PlotTree {
  if (!tree.groups.some(group => group.name === name)) return tree;
  return {...tree, activeGroup: name};
}

export function selectPlot(tree: PlotTree, name: string): PlotTree {
  const group = tree.groups.find(item => item.plots.some(plot => plot.name === name));
  if (!group) return tree;
  return {...tree, activeGroup: group.name, selectedPlot: name};
}

export function setPlotVisible(tree: PlotTree, name: string, visible: boolean): PlotTree {
  return {
    ...tree,
    groups: tree.groups.map(group => ({
      ...group,
      plots: group.plots.map(plot => (plot.name === name ? {...plot, visible} : plot)),
    })),
  };
}

function firstPlot(groups: readonly ViewerGroup[], groupName: string): string {
  const group = groups.find(item => item.name === groupName);
  return byName(group?.plots ?? [])[0]?.name
    ?? byName(groups.flatMap(item => item.plots))[0]?.name
    ?? "";
}

export function deletePlot(tree: PlotTree, name: string): PlotTree {
  const groups = tree.groups.map(group => ({
    ...group,
    plots: group.plots.filter(plot => plot.name !== name),
  }));
  const selectedPlot = tree.selectedPlot === name ? firstPlot(groups, tree.activeGroup) : tree.selectedPlot;
  return {...tree, groups, selectedPlot};
}

export function deleteGroup(tree: PlotTree, name: string): PlotTree {
  let groups = tree.groups.filter(group => group.name !== name);
  if (groups.length === 0) groups = [{name: "new group0", plots: []}];
  const activeGroup = tree.activeGroup === name ? byName(groups)[0].name : tree.activeGroup;
  const selectedStillThere = groups.some(group => group.plots.some(plot => plot.name === tree.selectedPlot));
  const selectedPlot = selectedStillThere ? tree.selectedPlot : firstPlot(groups, activeGroup);
  return {...tree, groups, activeGroup, selectedPlot};
}
