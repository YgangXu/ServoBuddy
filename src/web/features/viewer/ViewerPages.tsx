import {useState, useRef, useEffect, type DragEvent} from "react";
import type {SymbolImportHandle} from "./SymbolImport";
import {ProjectFiles,restoreDraft} from "./ProjectFiles";
import {removeWatches,watchColumns} from "./watchList";
import {foundAddress,probeSampleVars,sourceRows,variableRows} from "./variableModel";
import {transformColumns, transformSeries} from "./postprocess";
import type {Project,VariableConfig} from "./project";
import {useCapture} from "./useCapture";
import {ViewerSplitter} from "./ViewerSplitter";
import {AcquisitionSettings} from "./AcquisitionSettings";
import {CaptureBar} from "./CaptureBar";
import {useLiveMonitor} from "@/features/monitor/useLiveMonitor";
import {changeCurve, defaults, type CurveStyle, type Options} from "./plotData";
import type {ChannelDrag} from "./variableSelection";
import {ChannelHighlightProvider} from "./ChannelHighlight";
import {plotInGroup, updatePlot, addChannels, type PlotTree, removeSeries, renameGroup, renamePlot, selectPlot} from "./plotTree";
import {useMeasurement} from "./useMeasurement";
import {PlotEditor, type EditTarget} from "./PlotEditor";
import {PlotNavigator} from "./PlotNavigator";
import {PlotCanvas, type PlotCanvasHandle} from "./PlotCanvas";
import {StatisticsPanel} from "./StatisticsPanel";
import {useViewerKeys} from "./useViewerKeys";
import {ViewerMenu} from "./ViewerMenu";
import {PlotExport} from "./PlotExport";
import {Variables} from "./Variables";
export {TraceViewer} from "./TraceViewer";
import "./viewer.css";

export function VarViewer() {
  const [session,setSession]=useState(restoreDraft);
  const [epoch,setEpoch]=useState(0);
  return <Workspace key={epoch} initial={session.project} warning={session.warning} replace={project=>{
    setSession({project,warning:""}); setEpoch(n=>n+1);
  }}/>;
}

function Workspace({initial,warning,replace}:{initial:Project;warning:string;replace:(p:Project)=>void}) {
  const viewer = useViewerKeys();
  const [project,setProject]=useState(initial);
  const {tree,refreshMs}=project;
  const patch=(change:Partial<Project>)=>setProject(p=>({...p,...change}));
  const setTree=(next:PlotTree|((tree:PlotTree)=>PlotTree))=>setProject(p=>({...p,
    tree:typeof next==="function"?next(p.tree):next}));
  const editVariables=(ids:string[],change:VariableConfig)=>setProject(p=>{
    const variables={...p.variables};
    for(const id of ids) variables[id]={...variables[id],...change};
    return {...p,variables};
  });
  const source=useLiveMonitor(true,"all",refreshMs);
  const sources=sourceRows(source,project);
  const rows=variableRows(sources,project);
  const byChannel = new Map(source.series.map(series=>[series.channelId,series]));
  const sampled=rows.filter(r=>!r.offline);
  const variables=rows;
  const catalog=new Map(rows.map(r=>[r.id,{...r,address:foundAddress(r)}]));
  const followIds=sampled.filter(r=>!r.config.hidden).map(r=>r.id);
  const monitor={...source, variables,visibleIds:followIds,
    series:[
      ...transformSeries(sampled, sampled.flatMap(r=>{
        const series=byChannel.get(r.sourceId);
        return series ? [{...series,channelId:r.id,name:r.name,color:r.color}] : [];
      })),
      ...rows.filter(r=>r.offline).map(r=>({channelId:r.id,name:r.name,color:r.color,points:[]})),
    ]};
  const [editor, setEditor] = useState<EditTarget | null>(null);
  const [seriesMenu, setSeriesMenu] = useState<string | null>(null);
  const [markerOn, setMarkerOn] = useState<Record<string, {x0: boolean; x1: boolean}>>({});
  const streaming = monitor.status?.stream === "streaming";

  const rate = monitor.status ? `${(monitor.status.sampling_hz ?? 0).toFixed(2)} Hz` : "— Hz";
  const selected = plotInGroup(tree,tree.selectedPlot);
  const plotVariables = !selected ? [] : monitor.variables.filter(item => (
    selected?.seriesIds == null
      ? monitor.visibleIds.includes(item.id)
      : selected.seriesIds.includes(item.id)
  ));
  const statOptions = [...plotVariables].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  const [sampledIds, setSampledIds] = useState<readonly string[]>([]);
  const sampledSources = new Set(sampledIds);
  const mode = selected?.options?.mode ?? "Curve";
  const styles = new Map(selected?.options?.curves?.map(style => [style.id,style] as const));
  function editCurve(id: string, patch: Pick<CurveStyle,"hidden"|"color">) {
    if (!selected) return;
    const name = selected.name;
    setTree(current => {
      const target = current.groups.flatMap(group=>group.plots).find(plot=>plot.name===name);
      if (!target) return current;
      return updatePlot(current,name,{options:changeCurve(target.options ?? defaults,id,patch)});
    });
  }
  const valueIds = source.variables.map(r=>r.id);
  const markerKey=tree.selectedPlot;
  const marks = markerOn[markerKey] ?? {x0: false, x1: false};

  const capture = useCapture(source, valueIds);
  const {view} = capture;
  const columns = {data:transformColumns(sampled, watchColumns(sampled,capture.columns.data)),error:capture.columns.error};
  const frame = view?.frame ?? monitor.frame;
  const live = streaming && !view;
  const follow = Boolean(monitor.subscribed && !monitor.paused && live);
  const measuring = !live && mode === "Curve" && (marks.x0 || marks.x1);
  const measurement = useMeasurement(tree.selectedPlot, mode, live, statOptions.map(item => item.id));

  const openEditor = (kind: EditTarget["kind"], from: string) => {
    setSeriesMenu(null);
    const target = kind === "plot" ? tree.groups.flatMap(g=>g.plots).find(p=>p.name===from) : undefined;
    setEditor({kind, from, options: target?.options ?? defaults});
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
    let updated = applied.tree;
    if (editor.kind === "plot" && options.mode === "XY" && options.xId) {
      const plot = updated.groups.flatMap(g=>g.plots).find(p=>p.name===target);
      if (!catalog.has(options.xId)) return "X-axis variable is unavailable";
      if (plot && !(plot.seriesIds ?? monitor.visibleIds).includes(options.xId)) {
        updated = addChannels(updated,target,[options.xId],monitor.visibleIds);
      }
    }
    setTree(editor.kind === "group" ? updated : {
      ...updated,
      groups: updated.groups.map(g => ({...g, plots:g.plots.map(p =>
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

  const plotCanvas = useRef<PlotCanvasHandle>(null);
  const symbols = useRef<SymbolImportHandle>(null);
  const plotDrag = useRef<string | null>(null);
  const draggedChannel = useRef<ChannelDrag | null>(null);
  const assignChannels = (plotName: string, ids: string[], group?:string) => {
    const available = new Set(rows.map(item => item.id));
    const channels = ids.filter(id => available.has(id));
    if (!plotName || !channels.length) return;
    setSeriesMenu(null);
    setTree(current => addChannels(selectPlot(current,plotName,group),plotName,channels,monitor.visibleIds));
  };
  const dropSeries = (plotName: string, event: DragEvent, group?:string) => {
    event.preventDefault();
    const drag = draggedChannel.current;
    draggedChannel.current = null;
    const payload = event.dataTransfer.getData("text/plain");
    if (drag && (!payload || payload === drag.source)) assignChannels(plotName,drag.ids,group);
  };

  useEffect(() => {
    if (!live) return;
    setMarkerOn({});
  }, [live, tree.selectedPlot]);

  return (
    <section ref={viewer} className="mcu-page" aria-label="Var Viewer" style={{fontSize: "calc(13px * var(--mcu-font, 1))"}}>
      <ViewerMenu sampling={rate} locked={streaming}
        acquisition={<AcquisitionSettings acquisition={project.acquisition} elfName={project.elfPath || project.elfName} locked={streaming}
          change={acquisition=>patch({acquisition})} chooseElf={() => symbols.current?.choose()}/>}
        files={<ProjectFiles project={project} warning={warning}
        rename={name=>patch({name})} replace={replace}/>}/>
      <ChannelHighlightProvider>
      <div className="mcu-body var-layout">
        <aside className="mcu-side">
          <CaptureBar monitor={monitor} capture={capture} />
          <button
            type="button"
            className={`mcu-run ${streaming ? "is-running" : monitor.status?.error ? "is-error" : "is-stopped"}`}
            data-viewer-action="run" aria-keyshortcuts="Space" title="Space starts or stops acquisition"
            disabled={monitor.busy}
            onClick={() => {
              if (streaming) monitor.stopAcquisition();
              else {
                capture.reset();
                const group = project.tree.groups.find(item => item.name === project.tree.activeGroup);
                const byId = new Map(rows.map(item => [item.id, item]));
                const probe = Boolean(project.acquisition.probeSerial);
                const sampleVars = probeSampleVars(rows, project.tree, followIds);
                setSampledIds(sampleVars.map(item => item.id));
                const logged = (group?.plots ?? []).flatMap(plot => {
                  if (!plot.visible) return [];
                  return (plot.seriesIds ?? followIds).flatMap(id => {
                    const row = byId.get(id);
                    return row ? [row] : [];
                  });
                });
                const logColumns = logged.map(row => ({
                  name: row.name,
                  channel_id: probe || !row.offline ? row.sourceId : "",
                }));
                monitor.startAcquisition({
                  rate_hz: project.acquisition.sampleHz,
                  max_points: project.acquisition.maxPoints,
                  log: project.acquisition.logToFile,
                  log_directory: project.acquisition.logDirectory || "logs",
                  log_columns: logColumns,
                  log_views: logged.map(row => ({
                    id: row.id, name: row.name, type: row.type, config: row.config,
                  })),
                  ...(probe ? {
                    probe: {
                      kind: project.acquisition.probe,
                      serial: project.acquisition.probeSerial,
                      swd_khz: project.acquisition.swdKHz,
                      target: project.acquisition.targetName,
                      mode: project.acquisition.probeMode,
                    },
                    sample_vars: sampleVars,
                  } : {}),
                });
              }
            }}
          >
            {streaming ? "RUNNING" : `STOPPED${monitor.status?.error ? " " + monitor.status.error : ""}`}
          </button>
          <Variables locked={streaming} project={project} sources={sources} symbols={symbols} remove={ids=>setProject(p=>({...p,...removeWatches(p,ids,ids.flatMap(id=>{
            const row=rows.find(item=>item.id===id);
            return row ? [row.name,row.original] : [];
          }))}))}
            refreshOnElf={project.acquisition.refreshOnElf} stopOnElf={project.acquisition.stopOnElf}
            onElfChange={() => { if (streaming) monitor.stopAcquisition(); }}
            rows={rows} edit={editVariables} patch={patch} focus={(id,multi)=>{const row=catalog.get(id); if(row) source.selectChannel(row.sourceId,multi);}} draggedChannel={draggedChannel} />
          <div className="plots-block">
          <PlotNavigator plotDrag={plotDrag} tree={tree} setTree={setTree} edit={openEditor} dropSeries={dropSeries}>
            <div className="stack">
              <div className="plot-markers">
                <label>
                  x0 marker
                  <input
                    type="checkbox"
                    aria-label="x0 marker"
                    disabled={follow || mode !== "Curve"}
                    checked={marks.x0 && !follow}
                    onChange={event => {
                      const enabled = event.target.checked;
                      setMarkerOn(current => ({...current, [markerKey]: {...marks, x0: enabled}}));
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
                      setMarkerOn(current => ({...current, [markerKey]: {...marks, x1: enabled}}));
                    }}
                  />
                </label>
              </div>
              <StatisticsPanel frame={frame} streaming={live} measurement={measurement}
                mode={mode} statOptions={statOptions} values={columns.data.get(measurement.statSeries)}
                statError={measurement.statSeries ? columns.error : ""}
                color={rows.find(item => item.id === measurement.statSeries)?.color}
                onColor={measurement.statSeries ? color => editVariables([measurement.statSeries], {color}) : undefined} />
              <ul
                className="mcu-series"
                aria-label="plot series"
                onDragOver={event => { if (draggedChannel.current) event.preventDefault(); }}
                onDrop={event => dropSeries(tree.selectedPlot, event)}
              >
                {selected && !statOptions.length ? <li className="mcu-drop-hint">Drop a variable</li> : null}
                {statOptions.map(item => {
                  const sampledNow = sampledSources.has(item.sourceId) || sampledSources.has(item.id);
                  return (
                  <li key={item.id}>
                    <fieldset disabled={streaming && !sampledNow}>
                    {(mode !== "XY" || item.id !== (selected?.options?.xId || plotVariables[0]?.id)) && <>
                      <input type="checkbox" aria-label={"visible " + item.name}
                        checked={!styles.get(item.id)?.hidden}
                        onChange={e=>editCurve(item.id,{hidden:!e.target.checked})}/>
                      <input type="color" aria-label={"color " + item.name}
                        value={item.color}
                        onChange={e=>editVariables([item.id], {color: e.target.value})}/>
                    </>}
                    <button
                      type="button"
                      className="mcu-series-name"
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
                    </fieldset>
                  </li>
                  );
                })}
              </ul>
              <PlotExport name={tree.selectedPlot} frame={frame} channels={statOptions.filter(item => !item.offline)} streaming={live}
                captured={view ? columns.data : undefined} views={sampled} />
            </div>
          </PlotNavigator>
          </div>
        </aside>
        <ViewerSplitter />
        <PlotCanvas ref={plotCanvas} moving={plotDrag} catalog={catalog} formats={project.variables} layout="stack" linked={false} patch={patch}
          monitor={{frame, series:monitor.series, visibleIds:monitor.visibleIds, variables:monitor.variables}} tree={tree} select={name => setTree(current => selectPlot(current,name))}
          edit={name => openEditor("plot",name)} dropSeries={dropSeries} statOptions={statOptions}
          stopped={!live} sampledIds={sampledIds} columns={columns} marks={marks} follow={follow} measuring={measuring} measurement={measurement}
          maxViewPoints={project.acquisition.maxViewPoints} rateHz={(monitor.status?.sampling_hz || monitor.status?.rate_hz) ?? project.acquisition.sampleHz}
          recolor={(id, color) => editVariables([id], {color})} />
      </div>
      </ChannelHighlightProvider>
      {editor && <PlotEditor editor={editor} channels={variables} save={save} close={() => setEditor(null)} />}
    </section>
  );
}
