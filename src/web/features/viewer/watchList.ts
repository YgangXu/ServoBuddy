import type {Project} from "./project";

/** Remove presentation references only. Source IDs and sample storage belong to the monitor. */
export function removeWatches(project: Project, ids: readonly string[]): Partial<Project> {
  const removed = new Set(ids);
  const variables = {...project.variables};
  for (const id of removed) {
    if (variables[id]?.sourceId) delete variables[id];
    else variables[id] = {removed:true};
  }
  const keep = (id:string) => !removed.has(id);
  const tree = {...project.tree, groups:project.tree.groups.map(group=>({
    ...group, plots:group.plots.map(plot=>{
      const options=plot.options;
      return {...plot, seriesIds:plot.seriesIds?.filter(keep) ?? null,
        options:options && {...options, xId:keep(options.xId)?options.xId:"",
          curves:options.curves?.filter(curve=>keep(curve.id))}};
    }),
  }))};
  return {variables, tree, order:project.order.filter(keep)};
}

export function watchColumns(rows: readonly {id:string; sourceId:string}[], source: ReadonlyMap<string,number[]>) {
  const result = new Map<string,number[]>();
  for (const row of rows) {
    const samples = source.get(row.sourceId);
    if (samples) result.set(row.id,samples);
  }
  return result;
}
