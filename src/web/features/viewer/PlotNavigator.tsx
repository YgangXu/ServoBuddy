import {useRef, useState, type ReactNode, type Dispatch, type SetStateAction, type DragEvent} from "react";
import {plotInGroup, sharePlot, addGroup, addPlot, deleteGroup, deletePlot, orderedGroups, selectGroup, selectPlot, setPlotVisible, type PlotTree} from "./plotTree";

interface Props {
  children: ReactNode;
  tree: PlotTree;
  setTree: Dispatch<SetStateAction<PlotTree>>;
  plotDrag:{current:string|null};
  dropSeries: (name: string, event: DragEvent, group?:string) => void;
  edit: (kind: "plot" | "group", name: string) => void;
}

export function PlotNavigator({plotDrag,tree, setTree, dropSeries, edit, children}: Props) {
  const [menu, setMenu] = useState<{kind: "group" | "plot"; name: string} | null>(null);
  const groups = orderedGroups(tree);
  const treeDrag = useRef<string|null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  function share(name:string, target:string) {
    setTree(current=>sharePlot(current,name,target));
    setCollapsed(old=>{const next=new Set(old);next.delete(target);return next;});
    setMenu(null);
  }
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
    <div className="plot-tree-head">
      <h2>Plots</h2>
      <div className="plot-add">
        <button type="button" onClick={() => {
          const next = addPlot(tree);
          setTree(next);
          setMenu(null);
          edit("plot", next.selectedPlot);
        }}>
          Add plot
        </button>
        <button type="button" onClick={() => {
          const next = addGroup(tree);
          setTree(next);
          setMenu(null);
          edit("group", next.activeGroup);
        }}>
          Add group
        </button>
      </div>
    </div>
    <div className="mcu-plot-tree">
      <div className="mcu-groups" aria-label="plot groups">
        {groups.map((group, index) => (
          <div key={group.name} role="group" aria-label={"图组 "+group.name}>
            <button type="button" aria-label={`折叠或展开第 ${index + 1} 个图组`}
              aria-expanded={!collapsed.has(group.name)} onClick={() => toggle(group.name)}>
              {collapsed.has(group.name) ? "▸" : "▾"}
            </button>
            <button
              type="button"
              aria-pressed={tree.activeGroup === group.name}
              title="拖入图形以共享"
              onDragOver={event=>{
                const name=treeDrag.current ?? plotDrag.current;
                if (!name || group.plots.some(p=>p.name===name)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect="copy";
                event.currentTarget.dataset.acceptPlot="true";
              }}
              onDragLeave={event=>{delete event.currentTarget.dataset.acceptPlot;}}
              onDrop={event=>{
                event.preventDefault();
                delete event.currentTarget.dataset.acceptPlot;
                const name=treeDrag.current ?? plotDrag.current;
                treeDrag.current=null;
                plotDrag.current=null;
                if (name && event.dataTransfer.getData("application/x-servobuddy-plot")===name) share(name,group.name);
              }}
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
                      onChange={event => setTree(current => setPlotVisible(current, plot.name, event.target.checked, group.name))}
                    />
                    <button
                      type="button"
                      draggable
                      title={plot.shared ? "共享图形 · 拖到其他图组继续共享" : "拖到其他图组共享"}
                      onDragStart={event=>{
                        event.dataTransfer.setData("application/x-servobuddy-plot",plot.name);
                        event.dataTransfer.effectAllowed="copyMove";
                        treeDrag.current=plot.name;
                      }}
                      onDragEnd={()=>{treeDrag.current=null;}}
                      aria-pressed={tree.activeGroup === group.name && tree.selectedPlot === plot.name}
                      onDragOver={event => event.preventDefault()}
                      onDrop={event => dropSeries(plot.name, event, group.name)}
                      onClick={() => { setTree(current => selectPlot(current, plot.name, group.name)); setMenu(null); }}
                      onDoubleClick={() => openEditor("plot", plot.name)}
                      onContextMenu={event => {
                        event.preventDefault();
                        setTree(current => selectPlot(current, plot.name, group.name));
                        setMenu({kind: "plot", name: plot.name});
                      }}
                    >
                      {plot.name}{plot.shared && <span aria-hidden="true"> ↗</span>}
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
            {menu.kind==="plot" && groups.some(g=>!g.plots.some(p=>p.name===menu.name)) &&
              <select aria-label="共享到图组" value="" onChange={event=>share(menu.name,event.target.value)}>
                <option disabled value="">共享到图组…</option>
                {groups.filter(g=>!g.plots.some(p=>p.name===menu.name)).map(g=>
                  <option key={g.name} value={g.name}>{g.name}</option>)}
              </select>}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setTree(current => (menu.kind === "group" ? deleteGroup(current, menu.name) : deletePlot(current, menu.name)));
                setMenu(null);
              }}
            >
              {menu.kind === "group" ? "Delete group" : plotInGroup(tree,menu.name)?.shared ? "从当前组移除" : "Delete plot"}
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
