import {useState, useRef, useEffect, type DragEvent} from "react";
import {useCapture} from "./useCapture";
import {CaptureBar} from "./CaptureBar";
import {useLiveMonitor} from "@/features/monitor/useLiveMonitor";
import {defaults, type Options} from "./plotData";
import {addSeries, initialPlotTree, removeSeries, renameGroup, renamePlot, selectPlot, seriesForPlot, visiblePlots} from "./plotTree";
import {useMeasurement} from "./useMeasurement";
import {PlotEditor, type EditTarget} from "./PlotEditor";
import {PlotNavigator} from "./PlotNavigator";
import {PlotCanvas} from "./PlotCanvas";
import {StatisticsPanel} from "./StatisticsPanel";
import {ViewerMenu} from "./ViewerMenu";
import {PlotExport} from "./PlotExport";
import {Variables} from "./Variables";
export {TraceViewer} from "./TraceViewer";
import "./viewer.css";

export function VarViewer() {
  const [refreshMs, setRefreshMs] = useState(100);
  const monitor = useLiveMonitor(true, "all", refreshMs);
  const [tree, setTree] = useState(initialPlotTree);
  const [editor, setEditor] = useState<EditTarget | null>(null);
  const [seriesMenu, setSeriesMenu] = useState<string | null>(null);
  const [markerOn, setMarkerOn] = useState<Record<string, {x0: boolean; x1: boolean}>>({});
  const streaming = monitor.status?.stream === "streaming";

  const rate = monitor.status ? `${monitor.status.rate_hz.toFixed(2)} Hz` : "— Hz";
  const drawn = visiblePlots(tree);
  const selected = tree.groups.flatMap(group => group.plots).find(plot => plot.name === tree.selectedPlot);
  const plotVariables = monitor.variables.filter(item => (
    selected?.seriesIds == null
      ? monitor.visibleIds.includes(item.id)
      : selected.seriesIds.includes(item.id)
  ));
  const statOptions = [...plotVariables].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  const mode = selected?.options?.mode ?? "Curve";
  const valueIds = drawn.flatMap(plot => !streaming || (plot.options && plot.options.mode !== "Curve")
    ? seriesForPlot(plot, monitor.series, monitor.visibleIds).map(s => s.channelId || "") : []);
  const marks = markerOn[tree.selectedPlot] ?? {x0: false, x1: false};

  const capture = useCapture(monitor, valueIds);
  const {view, columns} = capture;
  const frame = view?.frame ?? monitor.frame;
  const live = streaming && !view;
  const follow = Boolean(monitor.subscribed && !monitor.paused && live);
  const measuring = !live && mode === "Curve" && (marks.x0 || marks.x1);
  const measurement = useMeasurement(tree.selectedPlot, mode, live, statOptions.map(item => item.id));

  const openEditor = (kind: EditTarget["kind"], from: string) => {
    setSeriesMenu(null);
    setEditor({kind, from, options: selected?.options ?? defaults});
  };

  const save = (draft: string, options: Options) => {
    if (!editor) return null;
    const applied = editor.kind === "plot"
      ? renamePlot(tree, editor.from, draft)
      : renameGroup(tree, editor.from, draft);
    if (applied.error) {
      return applied.error;
    }
    const target = draft || editor.from;
    setTree(editor.kind === "group" ? applied.tree : {
      ...applied.tree,
      groups: applied.tree.groups.map(g => ({...g, plots:g.plots.map(p =>
        p.name === target ? {...p, options} : p)})),
    });
    if (editor.kind === "plot" && draft && draft !== editor.from) {
      setMarkerOn(current => {
        if (!current[editor.from]) return current;
        const next = {...current, [draft]: current[editor.from]};
        delete next[editor.from];
        return next;
      });
    }
    return null;
  };

  const draggedChannel = useRef<string | null>(null);
  const dropSeries = (plotName: string, event: DragEvent) => {
    event.preventDefault();
    const channelId = event.dataTransfer.getData("text/plain") || draggedChannel.current;
    draggedChannel.current = null;
    if (!plotName || !channelId || !monitor.variables.some(item => item.id === channelId)) return;
    setSeriesMenu(null);
    setTree(current => addSeries(selectPlot(current, plotName), plotName, channelId, monitor.visibleIds));
  };

  useEffect(() => {
    if (!live) return;
    setMarkerOn(current => ({...current, [tree.selectedPlot]: {x0: false, x1: false}}));
  }, [live, tree.selectedPlot]);

  return (
    <section className="mcu-page" aria-label="Var Viewer" style={{fontSize: "calc(13px * var(--mcu-font, 1))"}}>
      <ViewerMenu sampling={rate} />
      <div className="mcu-body">
        <aside className="mcu-side">
          <button
            type="button"
            className={`mcu-run ${streaming ? "is-running" : "is-stopped"}`}
            disabled={monitor.busy}
            onClick={() => {
              if (streaming) monitor.stopAcquisition();
              else {
                capture.reset();
                monitor.startAcquisition();
              }
            }}
          >
            {streaming ? "RUNNING" : "STOPPED"}
          </button>
          <Variables monitor={monitor} draggedChannel={draggedChannel} />
          <PlotNavigator tree={tree} setTree={setTree} edit={openEditor} dropSeries={dropSeries}>
            <div className="stack">
              <label>
                x0 marker
                <input
                  type="checkbox"
                  aria-label="x0 marker"
                  disabled={follow || mode !== "Curve"}
                  checked={marks.x0 && !follow}
                  onChange={event => {
                    const enabled = event.target.checked;
                    setMarkerOn(current => ({...current, [tree.selectedPlot]: {...marks, x0: enabled}}));
                  }}
                />
              </label>
              <label>
                x1 marker
                <input
                  type="checkbox"
                  aria-label="x1 marker"
                  disabled={follow || mode !== "Curve"}
                  checked={marks.x1 && !follow}
                  onChange={event => {
                    const enabled = event.target.checked;
                    setMarkerOn(current => ({...current, [tree.selectedPlot]: {...marks, x1: enabled}}));
                  }}
                />
              </label>
              <StatisticsPanel frame={frame} streaming={live} measurement={measurement}
                mode={mode} statOptions={statOptions} values={columns.data.get(measurement.statSeries)}
                statError={measurement.statSeries ? columns.error : ""} />
              <ul
                className="mcu-series"
                aria-label="plot series"
                onDragOver={event => event.preventDefault()}
                onDrop={event => dropSeries(tree.selectedPlot, event)}
              >
                {selected && !statOptions.length ? <li className="mcu-drop-hint">拖入变量添加曲线</li> : null}
                {statOptions.map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onContextMenu={event => {
                        event.preventDefault();
                        setSeriesMenu(item.id);
                      }}
                    >
                      {item.name}
                    </button>
                    {seriesMenu === item.id ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setTree(current => removeSeries(current, current.selectedPlot, item.id, monitor.visibleIds));
                          setSeriesMenu(null);
                        }}
                      >
                        Delete var
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <PlotExport name={tree.selectedPlot} frame={frame} channels={statOptions} streaming={live} captured={view?.data} />
            </div>
          </PlotNavigator>
        </aside>
        <PlotCanvas controls={<CaptureBar refreshMs={refreshMs} setRefreshMs={setRefreshMs} monitor={monitor} capture={capture} />} trigger={view?.hit}
          monitor={{frame, series:monitor.series, visibleIds:monitor.visibleIds}} tree={tree} select={name => setTree(current => selectPlot(current,name))}
          edit={name => openEditor("plot",name)} dropSeries={dropSeries} statOptions={statOptions}
          stopped={!live} columns={columns} marks={marks} follow={follow} measuring={measuring} measurement={measurement} />
      </div>
      {editor && <PlotEditor editor={editor} statOptions={statOptions} save={save} close={() => setEditor(null)} />}
    </section>
  );
}
