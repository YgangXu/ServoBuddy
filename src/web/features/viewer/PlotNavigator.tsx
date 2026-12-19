import {useRef, useState, type ReactNode, type Dispatch, type SetStateAction, type DragEvent} from "react";
import {sharePlot, addGroup, addPlot, deleteGroup, deletePlot, orderedGroups, selectGroup, selectPlot, setPlotVisible, type PlotTree} from "./plotTree";

interface Props {
  children: ReactNode;
  tree: PlotTree;
  setTree: Dispatch<SetStateAction<PlotTree>>;
  plotDrag:{current:string|null};
  dropSeries: (name: string, event: DragEvent, group?:string) => void;
  edit: (kind: "plot" | "group", name: string) => void;
}

export function PlotNavigator({plotDrag,tree, setTree, dropSeries, edit, children}: Props) {
  const [menu, setMenu] = useState<{kind: "group" | "plot"; name: string; x: number; y: number; nest: boolean} | null>(null);
  const groups = orderedGroups(tree);
  const treeDrag = useRef<string|null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  function share(name:string, target:string) {
    setTree(current=>sharePlot(current,name,target));
    setCollapsed(old=>{const next=new Set(old);next.delete(target);return next;});
    setMenu(null);
  }
  function openMenu(kind: "group" | "plot", name: string, event: {clientX: number; clientY: number}) {
    setMenu({kind, name, nest: false,
      x: Math.max(0, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(0, Math.min(event.clientY, window.innerHeight - 180))});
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
          <div key={group.name} role="group" aria-label={"group "+group.name}>
            <button type="button" aria-label={`collapse or expand group ${index + 1}`}
              aria-expanded={!collapsed.has(group.name)} onClick={() => toggle(group.name)}>
              {collapsed.has(group.name) ? "▸" : "▾"}
            </button>
            <button
              type="button"
              aria-pressed={tree.activeGroup === group.name}
              title="Drop a plot to share it"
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
                openMenu("group", group.name, event);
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
                      title={plot.shared ? "Shared plot · drop onto another group to share it" : "Drop onto another group to share"}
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
                        openMenu("plot", plot.name, event);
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
        {menu ? <>
          <div className="var-dismiss" onPointerDown={() => setMenu(null)} onContextMenu={event => { event.preventDefault(); setMenu(null); }} />
          <div className="var-context" role="menu" aria-label={menu.kind === "group" ? "group menu" : "plot menu"}
            style={{left: menu.x, top: menu.y}}>
            <div className="var-nest" onMouseEnter={() => setMenu({...menu, nest: true})}>
              <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={menu.nest}
                onClick={() => setMenu({...menu, nest: true})}>New</button>
              {menu.nest ? <div className="var-flyout" role="menu" aria-label="New">
                {menu.kind === "group" ? <button type="button" role="menuitem" onClick={() => {
                  const next = addGroup(tree);
                  setTree(next); setMenu(null); edit("group", next.activeGroup);
                }}>Group</button> : null}
                <button type="button" role="menuitem" onClick={() => {
                  const next = addPlot(tree, menu.kind === "group" ? menu.name : tree.activeGroup);
                  setTree(next); setMenu(null); edit("plot", next.selectedPlot);
                }}>Plot</button>
              </div> : null}
            </div>
            <button type="button" role="menuitem" onClick={() => {
              setTree(current => (menu.kind === "group" ? deleteGroup(current, menu.name) : deletePlot(current, menu.name)));
              setMenu(null);
            }}>{menu.kind === "group" ? "Delete group" : "Delete plot"}</button>
            <button type="button" role="menuitem" onClick={() => openEditor(menu.kind, menu.name)}>Properties</button>
          </div>
        </> : null}
      </div>
      {tree.selectedPlot && children}
    </div>
  </>;
}
