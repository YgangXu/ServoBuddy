import {useState, useEffect, useRef, type ReactNode, type DragEvent} from "react";
import {WaveformHost, type WaveformHostHandle} from "@/core/visualization/WaveformHost";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {Columns} from "@/features/monitor/useColumns";
import {ValuePlot} from "./ValuePlot";
import {numberText} from "./plotData";
import {seriesForPlot, visiblePlots, type PlotTree} from "./plotTree";
import {indexSeconds, type Measurement} from "./useMeasurement";

interface Props {
  controls: ReactNode;
  trigger?: number | null;
  monitor: Pick<LiveMonitor, "frame" | "series" | "visibleIds">;
  tree: PlotTree;
  select: (plot: string) => void;
  edit: (plot: string) => void;
  dropSeries: (plot: string, event: DragEvent) => void;
  statOptions: readonly {id: string; name: string}[];
  columns: Columns;
  marks: {x0:boolean; x1:boolean};
  stopped: boolean;
  follow: boolean;
  measuring: boolean;
  measurement: Pick<Measurement, "selectRange" | "setStatEdges">;
}

export function PlotCanvas({controls, trigger, monitor, tree, select, edit, dropSeries, statOptions, columns, marks, stopped, follow, measuring, measurement}: Props) {
  const {selectRange, setStatEdges} = measurement;
  const hostRef = useRef<WaveformHostHandle>(null);
  const drawn = visiblePlots(tree);
  const selected = tree.groups.flatMap(group => group.plots).find(plot => plot.name === tree.selectedPlot);
  const [layout, setLayout] = useState("stack");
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
  useEffect(() => setCursors({x0:null,x1:null}), [tree.selectedPlot, mode]);
  useEffect(() => {
    hostRef.current?.setMarker("x0", marks.x0);
  }, [marks.x0, tree.selectedPlot, selected?.visible, mode]);
  useEffect(() => {
    hostRef.current?.setMarker("x1", marks.x1);
  }, [marks.x1, tree.selectedPlot, selected?.visible, mode]);
  const seconds = (index: number) => monitor.frame ? indexSeconds(monitor.frame, index) : 0;
  const cursorDelta = cursors.x0 != null && cursors.x1 != null
    ? Math.abs(seconds(cursors.x1) - seconds(cursors.x0)) : 0;
  return (
    <section className="mcu-plots" aria-label="Plots">
      {controls}
      <div className="plot-tools">
        <strong>Plots</strong>
        <select aria-label="多图布局" value={layout} onChange={e => setLayout(e.target.value)}>
          <option value="stack">上下</option><option value="row">左右</option><option value="grid">网格</option>
        </select>
        {selected && <button onClick={() => edit(selected.name)}>图形属性</button>}
        {mode === "Curve" && <>
          <button disabled={follow} onClick={() => hostRef.current?.fit()}>适应窗口</button>
          <span>滚轮缩放 · 拖动平移</span>
          {cursors.x0 != null && cursors.x1 != null && measuring &&
            <output>Δt {numberText(cursorDelta)} s · 1/Δt {numberText(cursorDelta ? 1/cursorDelta : undefined)} Hz</output>}
        </>}
      </div>
      {measuring && <div className="cursor-values" aria-label="游标测量">
        {columns.error || statOptions.map(item => {
          const column = columns.data.get(item.id);
          const at = (index: number | null) => index == null ? NaN : column?.[index - firstSample] ?? NaN;
          const a = at(cursors.x0), b = at(cursors.x1);
          return <span key={item.id}>{item.name}　{marks.x0 && "x0 " + numberText(a)}　{marks.x1 && "x1 " + numberText(b)}
            {marks.x0 && marks.x1 && "　Δ " + numberText(b - a)}</span>;
        })}
      </div>}
      <div className="mcu-plot-stack" data-layout={layout} data-last-sample={monitor.frame?.last_sample_index}>
        {(drawn.length > 0 ? drawn : [null]).map(plot => (
          <div
            key={plot?.name ?? "empty"}
            className="plot-canvas"
            data-selected={plot?.name === tree.selectedPlot}
            onPointerDownCapture={() => {
              if (plot && plot.name !== tree.selectedPlot) select(plot.name);
            }}
            onDragOver={event => event.preventDefault()}
            onDrop={event => { if (plot) dropSeries(plot.name, event); }}
          >
            {plot && <div className="plot-caption" onDoubleClick={() => edit(plot.name)}>
              {plot.name}　·　{plot.options?.mode ?? "Curve"}
            </div>}
            {plot?.options && plot.options.mode !== "Curve" ? (
              <ValuePlot name={plot.name} options={plot.options} columns={columns}
                series={seriesForPlot(plot, monitor.series, monitor.visibleIds)} />
            ) : plot ? (
              <div className="curve-body" data-playhead-label="触发" data-grid={plot.options?.grid ?? true}>
              <WaveformHost
                playhead={trigger}
                onMarkers={plot.name === tree.selectedPlot ? setCursors : undefined}
                ref={plot.name === tree.selectedPlot ? hostRef : undefined}
                frame={monitor.frame}
                series={plotSeries(plot)}
                view={follow ? "follow" : "inspect"}
                markers={plot.name === tree.selectedPlot}
                stats={plot.name === tree.selectedPlot && selectRange && !follow}
                onStatsRange={plot.name === tree.selectedPlot ? edges => setStatEdges(old =>
                  old?.x0 === edges?.x0 && old?.x1 === edges?.x1 ? old : edges) : undefined}
                aria-label={plot.name}
              />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
