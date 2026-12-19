import {Fragment, useState, useEffect, useRef, useImperativeHandle, forwardRef, type DragEvent} from "react";
import {WaveformHost, type WaveformHostHandle} from "@/core/visualization/WaveformHost";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {Columns} from "@/features/monitor/useColumns";
import {PlotDivider, tracks} from "./PlotDivider";
import {PlotTile} from "./PlotTile";
import type {Project} from "./project";
import {duplicatePlot,updatePlot} from "./plotTree";
import {ValuePlot} from "./ValuePlot";
import {SampleReadout} from "./SampleReadout";
import {CurveLegend} from "./CurveLegend";
import {changeCurve, defaults, numberText} from "./plotData";
import {plotInGroup, seriesForPlot, canvasPlots, reorderPlots, resizePlots, type PlotTree} from "./plotTree";
import {indexSeconds, type Measurement} from "./useMeasurement";

interface Props {
  moving: {current:string|null};
  formats: Project["variables"];
  layout:string; linked:boolean; patch:(p:Partial<Project>)=>void;
  catalog: ReadonlyMap<string,{address:string; type?:string; sourceId?: string; name?: string; color?: string}>;
  sampledIds?: readonly string[];
  monitor: Pick<LiveMonitor, "frame" | "series" | "visibleIds" | "variables">;
  tree: PlotTree;
  select: (plot: string) => void;
  edit: (plot: string) => void;
  dropSeries: (plot: string, event: DragEvent) => void;
  statOptions: readonly {id: string; name: string}[];
  columns: Columns;
  marks: {x0:boolean; x1:boolean};
  stopped: boolean;
  follow: boolean;
  maxViewPoints?: number;
  rateHz?: number;
  measuring: boolean;
  measurement: Pick<Measurement, "selectRange" | "setStatEdges">;
  recolor?: (id: string, color: string) => void;
}

export interface PlotCanvasHandle { fit: () => void }

export const PlotCanvas = forwardRef<PlotCanvasHandle, Props>(function PlotCanvas({moving,formats,layout,linked,patch, catalog, sampledIds, monitor, tree, select, edit, dropSeries, statOptions, columns, marks, stopped, follow, maxViewPoints, rateHz, measuring, measurement, recolor}, ref) {
  const {selectRange, setStatEdges} = measurement;
  const hostRef = useRef<WaveformHostHandle>(null);
  const all = canvasPlots(tree);
  const [max,setMax]=useState<string|null>(null);
  useEffect(() => { setMax(null); }, [tree.activeGroup]);
  const expanded=all.find(p=>p.name===max && p.name===tree.selectedPlot);
  const drawn=expanded?[expanded]:all;
  useEffect(() => { if (max && !expanded) setMax(null); }, [max, expanded]);
  const axis = expanded || drawn.length < 2 ? null :
    layout === "stack" ? "stackWeight" : layout === "row" ? "rowWeight" : null;
  const template = axis ? tracks(axis, drawn.map(plot => plot[axis] ?? 1)) : undefined;
  const stack=useRef<HTMLDivElement>(null);
  const lastLinked=useRef<unknown>(null);
  useEffect(()=>{
    if(!linked || follow) lastLinked.current=null;
  },[linked,follow]);
  useEffect(()=>{
    const root=stack.current;
    if(!root || !linked) return;
    const broadcast=(event:Event)=>{
      lastLinked.current=(event as CustomEvent).detail;
      for(const canvas of root.querySelectorAll("canvas")) {
        if(canvas!==event.target) canvas.dispatchEvent(new CustomEvent("waveform-apply",{detail:(event as CustomEvent).detail}));
      }
    };
    root.addEventListener("waveform-view",broadcast);
    return ()=>root.removeEventListener("waveform-view",broadcast);
  },[linked]);
  const selected = plotInGroup(tree,tree.selectedPlot);

  const [cursors, setCursors] = useState<{x0: number | null; x1: number | null}>({x0:null, x1:null});
  const mode = selected?.options?.mode ?? "Curve";
  const firstSample = monitor.frame?.first_sample_index ?? 0;
  const plotSeries = (plot: NonNullable<typeof selected>) => {
    const series = seriesForPlot(plot, monitor.series, monitor.visibleIds);
    if (!stopped) return series;
    return series.map(item => {
      const values = columns.data.get(item.channelId || "");
      if (!values) return item;
      return {...item, points:values.map((n,i) => {
        const value = Number.isFinite(n) ? n : null;
        return {sample_index:firstSample + i, min:value, max:value};
      })};
    });
  };
  useEffect(() => {
    if(!linked) setCursors({x0:null,x1:null});
    if(linked && lastLinked.current) {
      for(const canvas of stack.current?.querySelectorAll("canvas")||[]) {
        canvas.dispatchEvent(new CustomEvent("waveform-apply",{detail:lastLinked.current}));
      }
    }
  }, [tree.selectedPlot, mode, linked, drawn.length]);
  const markerTarget=linked ? "linked" : tree.selectedPlot;
  useEffect(() => {
    hostRef.current?.setMarker("x0", marks.x0);
  }, [marks.x0, markerTarget, selected?.visible, mode]);
  useEffect(() => {
    hostRef.current?.setMarker("x1", marks.x1);
  }, [marks.x1, markerTarget, selected?.visible, mode]);
  const cursorDelta = cursors.x0 != null && cursors.x1 != null && monitor.frame
    ? Math.abs(indexSeconds(monitor.frame, cursors.x1) - indexSeconds(monitor.frame, cursors.x0)) : 0;
  useImperativeHandle(ref, () => ({fit: () => hostRef.current?.fit()}), []);
  return (
    <section className="mcu-plots" aria-label="Plots">
      {cursors.x0 != null && cursors.x1 != null && measuring &&
        <output className="plot-delta">Δt {numberText(cursorDelta)} s · 1/Δt {numberText(cursorDelta ? 1/cursorDelta : undefined)} Hz</output>}
      {measuring && <div className="cursor-values" aria-label="cursor values">
        {columns.error || statOptions.map(item => {
          const column = columns.data.get(item.id);
          const at = (index: number | null) => index == null ? NaN : column?.[index - firstSample] ?? NaN;
          const a = at(cursors.x0), b = at(cursors.x1);
          return <span key={item.id}>{item.name}　{marks.x0 && "x0 " + numberText(a)}　{marks.x1 && "x1 " + numberText(b)}
            {marks.x0 && marks.x1 && "　Δ " + numberText(b - a)}</span>;
        })}
      </div>}
      <div className="mcu-plot-stack" ref={stack}
        style={axis ? {gap:0, gridTemplateColumns:axis==="rowWeight" ? template : undefined,
          gridTemplateRows:axis==="stackWeight" ? template : undefined} : undefined}
        data-layout={expanded?"stack":layout} data-last-sample={monitor.frame?.last_sample_index}>
        {drawn.map((plot,index) => (
          <Fragment key={plot.name}>
          <PlotTile plot={plot} index={index} free={layout==="free" && !expanded}
            selected={plot.name===tree.selectedPlot} maximized={!!expanded}
            maximize={()=>setMax(expanded?null:plot.name)} select={()=>select(plot.name)}
            edit={()=>edit(plot.name)}
            dragging={name => {moving.current = name;}}
            drop={event => {
              const source = moving.current;
              if (!source) return dropSeries(plot.name,event);
              event.preventDefault();
              moving.current = null;
              if (source !== plot.name) patch({tree:reorderPlots(tree,source,plot.name)});
            }}
            duplicate={()=>patch({tree:duplicatePlot(tree,plot.name)})}
            move={box=>patch({tree:updatePlot(tree,plot.name,{box})})}>
            {plot.options && plot.options.mode !== "Curve" ? (
              <ValuePlot catalog={catalog} formats={formats} name={plot.name} options={plot.options} columns={columns}
                series={(() => {
                  const ids = plot.seriesIds ?? monitor.visibleIds;
                  const have = new Map(monitor.series.map(item => [item.channelId, item]));
                  return ids.flatMap(id => {
                    const found = have.get(id);
                    if (found) return [found];
                    const row = catalog.get(id);
                    return row ? [{channelId: id, name: row.name ?? id, color: row.color ?? "#385676", unit: "", points: []}] : [];
                  });
                })()}
                running={!stopped} sampledIds={sampledIds}
                setFormat={(id, format) => {
                  patch({tree:updatePlot(tree, plot.name, {options: changeCurve(plot.options ?? defaults, id, {format})})});
                }} />
            ) : plot ? (
              <CurveLegend series={plotSeries(plot)} options={plot.options ?? defaults}
                change={options => patch({tree:updatePlot(tree, plot.name, {options})})}
                recolor={recolor}
                markerValue={plot.name === tree.selectedPlot && marks.x0 && cursors.x0 != null ? id => {
                  const column = columns.data.get(id);
                  const value = column?.[cursors.x0! - firstSample];
                  return value;
                } : undefined}>
              {visible => <div className="curve-body" data-time-zoom={follow ? undefined : "enabled"}
                onDoubleClick={() => { if (plot.name === tree.selectedPlot && !follow) hostRef.current?.fit(); }}
                data-sample-hover={stopped ? "on" : undefined}
                data-x-min={follow && monitor.frame && maxViewPoints && rateHz ? followWindow(monitor.frame, maxViewPoints, rateHz).min : plot.options?.xRange?.[0]}
                data-x-max={follow && monitor.frame && maxViewPoints && rateHz ? followWindow(monitor.frame, maxViewPoints, rateHz).max : plot.options?.xRange?.[1]}
                data-y-min={plot.options?.yRange?.[0]} data-y-max={plot.options?.yRange?.[1]}
                data-width={plot.options?.width} data-dash={plot.options?.dash} data-grid={plot.options?.grid ?? true}>
              <WaveformHost
                onMarkers={plot.name === tree.selectedPlot ? setCursors : undefined}
                ref={plot.name === tree.selectedPlot ? hostRef : undefined}
                frame={monitor.frame}
                series={visible}
                axisUnit="s"
                sampleMarkers
                view={follow ? "follow" : "inspect"}
                markers={plot.name === tree.selectedPlot}
                stats={plot.name === tree.selectedPlot && selectRange && !follow}
                onStatsRange={plot.name === tree.selectedPlot ? edges => setStatEdges(old =>
                  old?.x0 === edges?.x0 && old?.x1 === edges?.x1 ? old : edges) : undefined}
                aria-label={plot.name}
              />
              {stopped && monitor.frame && <SampleReadout frame={monitor.frame} columns={columns} series={visible}
                linked={linked && measuring && plot.name !== tree.selectedPlot ? cursors : undefined} />}
              </div>}
              </CurveLegend>
            ) : null}
          </PlotTile>
          {axis && index < drawn.length - 1 && <PlotDivider axis={axis} plots={drawn} index={index}
            save={sizes => patch({tree:resizePlots(tree,axis,sizes)})}/>}
          </Fragment>
        ))}
      </div>
    </section>
  );
});

function followWindow(frame: {time_start_ns: number; time_end_ns: number}, maxViewPoints: number, rateHz: number) {
  const width = maxViewPoints / Math.max(1, rateHz);
  const last = frame.time_end_ns / 1e9;
  const min = last < width ? 0 : last - width;
  return {min, max: min === 0 ? Math.max(last, width) : min + width};
}
