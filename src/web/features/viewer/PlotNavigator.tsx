import {useState, type ReactNode, type Dispatch, type SetStateAction, type DragEvent} from "react";
import {addGroup, addPlot, deleteGroup, deletePlot, orderedGroups, selectGroup, selectPlot, setPlotVisible, type PlotTree} from "./plotTree";

interface Props {
  children: ReactNode;
  tree: PlotTree;
  setTree: Dispatch<SetStateAction<PlotTree>>;
  dropSeries: (name: string, event: DragEvent) => void;
  edit: (kind: "plot" | "group", name: string) => void;
}

export function PlotNavigator({tree, setTree, dropSeries, edit, children}: Props) {
  const [menu, setMenu] = useState<{kind: "group" | "plot"; name: string} | null>(null);
  const groups = orderedGroups(tree);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  function toggle(name: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }
  function openEditor(kind: "plot" | "group", name: string) {
    setMenu(null);
    edit(kind, name);
  }
  return <>
    <h2>Plots</h2>
    <div className="stack">
      <button type="button" onClick={() => { setTree(addPlot); setMenu(null); }}>
        Add plot
      </button>
      <button type="button" onClick={() => { setTree(addGroup); setMenu(null); }}>
        Add group
      </button>
    </div>
    <div className="mcu-plot-tree">
      <div className="mcu-groups" aria-label="plot groups">
        {groups.map((group, index) => (
          <div key={group.name}>
            <button type="button" aria-label={`折叠或展开第 ${index + 1} 个图组`}
              aria-expanded={!collapsed.has(group.name)} onClick={() => toggle(group.name)}>
              {collapsed.has(group.name) ? "▸" : "▾"}
            </button>
            <button
              type="button"
              aria-pressed={tree.activeGroup === group.name}
              onClick={event => { event.preventDefault(); setTree(current => selectGroup(current, group.name)); setMenu(null); }}
              onContextMenu={event => {
                event.preventDefault();
                setTree(current => selectGroup(current, group.name));
                setMenu({kind: "group", name: group.name});
              }}
            >
              {group.name}
            </button>
            {!collapsed.has(group.name) && <ul>
              {group.plots.map(plot => (
                <li key={plot.name}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`${plot.name} visible`}
                      checked={plot.visible}
                      onChange={event => setTree(current => setPlotVisible(current, plot.name, event.target.checked))}
                    />
                    <button
                      type="button"
                      aria-pressed={tree.selectedPlot === plot.name}
                      onDragOver={event => event.preventDefault()}
                      onDrop={event => dropSeries(plot.name, event)}
                      onClick={() => { setTree(current => selectPlot(current, plot.name)); setMenu(null); }}
                      onDoubleClick={() => openEditor("plot", plot.name)}
                      onContextMenu={event => {
                        event.preventDefault();
                        setTree(current => selectPlot(current, plot.name));
                        setMenu({kind: "plot", name: plot.name});
                      }}
                    >
                      {plot.name}
                    </button>
                  </label>
                </li>
              ))}
            </ul>}
          </div>
        ))}
        {menu ? (
          <div className="mcu-menu" role="menu" aria-label={menu.kind === "group" ? "group menu" : "plot menu"}>
            {menu.kind === "group" ? (
              <button type="button" role="menuitem" onClick={() => { setTree(current => addGroup(selectGroup(current, menu.name))); setMenu(null); }}>
                New group
              </button>
            ) : null}
            <button type="button" role="menuitem" onClick={() => { setTree(current => addPlot(current, menu.name && menu.kind === "group" ? menu.name : current.activeGroup)); setMenu(null); }}>
              New plot
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setTree(current => (menu.kind === "group" ? deleteGroup(current, menu.name) : deletePlot(current, menu.name)));
                setMenu(null);
              }}
            >
              {menu.kind === "group" ? "Delete group" : "Delete plot"}
            </button>
            <button type="button" role="menuitem" onClick={() => openEditor(menu.kind, menu.name)}>
              Properties
            </button>
          </div>
        ) : null}
      </div>
      {tree.selectedPlot && children}
    </div>
  </>;
}
