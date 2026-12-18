import {MeasuredPlot, type Measurement} from "./MeasuredPlot";
import {useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode} from "react";
import {
  PRESENTATION_LABEL,
  type ChartLayoutTemplate,
} from "@/core/tool-runtime/presentation";
import {WaveformHost, type WaveformHostHandle} from "@/core/visualization/WaveformHost";
import {
  SpectrogramHost,
  spectrogramNote,
  type StftFrame,
  type StftMetrics,
} from "@/core/visualization/SpectrogramHost";
import {OverviewHost} from "@/core/visualization/OverviewHost";
import type {PresentationMode} from "@/shared/types/analysis";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import {applyPanelOrder, moveId, reorderIds} from "@/core/workspace/panelOrder";
import {emptyCanvasView} from "@/core/workspace/chartTabs";
import {useWorkspaceStore} from "@/core/workspace/store";
import {analogInterval, formatAnalogStats, type TimedSample} from "./intervalStats";

function PanelMoreMenu({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  return (
    <div className={`panel-more${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="panel-more-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title="更多操作"
        onClick={event => {
          event.stopPropagation();
          setOpen(value => !value);
        }}
      >
        ⋯
      </button>
      {open ? (
        <div
          className="panel-more-panel"
          role="menu"
          aria-label={label}
          onClick={event => event.stopPropagation()}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

export type WaveformPanel = {
  id: string;
  kind: "waveform";
  title: string;
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  emptyHint?: string;
  axisLabel?: (sampleIndex: number) => string;
  /** Live follow locks the window. Pause and stop use inspect. */
  view?: "fit" | "follow" | "inspect";
  /** MCUViewer x0/x1 drag lines. Used after the display stops and during replay. */
  markers?: boolean;
  /** Analog interval statistics on a stopped or replayed plot. */
  statistics?: boolean;
  /** Completed Dataset shown on this same plot. Seeking does not rewrite samples. */
  replay?: {
    first: number;
    end: number;
    cursor: number;
    integrity?: string;
  };
};

export type SpectrogramPanel = {
  id: string;
  kind: "spectrogram";
  title: string;
  frames: StftFrame[];
  metrics: StftMetrics;
  emptyHint?: string;
};

export type PanelSpec = WaveformPanel | SpectrogramPanel | {
  id: string; title: string; kind: "measurement"; data: Measurement; emptyHint?: string;
};

export type ChartViewActions = {
  useCurrentView: () => void;
  fitAll: () => void;
};

interface Props {
  title: string;
  subtitle: string;
  mode: PresentationMode;
  panels: PanelSpec[];
  onPanelSelect?: (id:string) => void;
  selectedPanel?: string;
  overview: {
    frame: DisplayFrame | null;
    series: WaveformSeries[];
  };
  rangeBounds?: {first: number; end: number; total: number; limit: number} | null;
  onSelectFullRange?: () => void;
  onViewActions?: (actions: ChartViewActions) => void;
  onCursorReadout?: (text: string) => void;
  /** Click a series legend / reverse-locate channel (observe charts). */
  onSeriesSelect?: (channelId: string) => void;
  focusedChannelId?: string;
  onReplayCursor?: (sampleIndex: number) => void;
  /** Raw samples for the statistics series. Display envelopes are not used. */
  onStatSamples?: (channelId: string, first: number, count: number) => Promise<TimedSample[]>;
  /** Busts the raw-sample cache when the quality policy changes. */
  statRevision?: string;
}

function nearestPoint(series: WaveformSeries, index: number) {
  if (!series.points.length) return null;
  let best = series.points[0];
  let distance = Math.abs(best.sample_index - index);
  for (const point of series.points) {
    const next = Math.abs(point.sample_index - index);
    if (next < distance) {
      best = point;
      distance = next;
    }
  }
  return best;
}

function formatMarkers(panel: WaveformPanel, markers: {x0: number | null; x1: number | null}): string {
  const parts: string[] = [];
  if (markers.x0 != null) {
    const values = panel.series.map(series => sampleValue(series, markers.x0!)).join(" · ");
    parts.push(`x0 ${frameTime(panel, markers.x0)}${values ? ` · ${values}` : ""}`);
  }
  if (markers.x1 != null) parts.push(`x1 ${frameTime(panel, markers.x1)}`);
  if (markers.x0 != null && markers.x1 != null) {
    parts.push(`x1-x0 ${frameDelta(panel, markers.x0, markers.x1)}`);
  }
  return parts.join(" · ");
}

function sampleValue(series: WaveformSeries, index: number): string {
  const point = nearestPoint(series, index);
  if (!point || point.min == null || point.max == null) return `${series.name || "通道"}=—`;
  if (point.min === point.max) return `${series.name || "通道"}=${Number(point.min).toPrecision(6)}`;
  return `${series.name || "通道"}=${Number(point.min).toPrecision(5)}…${Number(point.max).toPrecision(5)}`;
}

function formatCursor(index: number, panel: WaveformPanel): string {
  const parts = panel.series.map(series => sampleValue(series, index));
  const axis = panel.axisLabel?.(index) || frameTime(panel, index);
  return [`#${index}`, axis, ...parts].filter(Boolean).join(" · ");
}

function frameSeconds(panel: WaveformPanel, index: number): number | null {
  const frame = panel.frame;
  if (!frame) return null;
  const span = Math.max(1, frame.last_sample_index - frame.first_sample_index);
  const rate = (frame.time_end_ns - frame.time_start_ns) / span;
  return (frame.time_start_ns + (index - frame.first_sample_index) * rate) / 1e9;
}

function frameTime(panel: WaveformPanel, index: number): string {
  const seconds = frameSeconds(panel, index);
  return seconds == null ? "" : `${seconds.toFixed(5)} s`;
}

function frameDelta(panel: WaveformPanel, from: number, to: number): string {
  const start = frameSeconds(panel, from);
  const end = frameSeconds(panel, to);
  if (start == null || end == null) return "";
  return `${(end - start).toFixed(5)} s`;
}

function clonePanel(panel: PanelSpec, copyIndex: number): PanelSpec {
  const id = `${panel.id}__copy_${copyIndex}`;
  const title = `${panel.title}（副本）`;
  if (panel.kind === "spectrogram") {
    return {...panel, id, title};
  }
  return {...panel, id, title};
}

function panelLimit(layout: ChartLayoutTemplate): number {
  if (layout === "single") return 1;
  if (layout === "grid") return 4;
  return 2;
}

export function ChartWorkspace({
  title,
  subtitle,
  mode,
  panels,
  onPanelSelect,
  selectedPanel,
  overview,
  rangeBounds,
  onSelectFullRange,
  onViewActions,
  onCursorReadout,
  onSeriesSelect,
  focusedChannelId,
  onReplayCursor,
  onStatSamples,
  statRevision,
}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const chartTabs = useWorkspaceStore(state => state.chartTabs);
  const activeChartTabId = useWorkspaceStore(state => state.activeChartTabId);
  const setActiveChartTab = useWorkspaceStore(state => state.setActiveChartTab);
  const closeChartTab = useWorkspaceStore(state => state.closeChartTab);
  const patchActiveCanvasView = useWorkspaceStore(state => state.patchActiveCanvasView);
  const fitViewToken = useWorkspaceStore(state => state.fitViewToken);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const hostRefs = useRef<Record<string, WaveformHostHandle | null>>({});
  const [cursorReadout, setCursorReadout] = useState("点击波形查看光标处数值");
  const [markerState, setMarkerState] = useState<Record<string, {x0: number | null; x1: number | null}>>({});
  const [statSeries, setStatSeries] = useState<Record<string, string>>({});
  const [statRangeOn, setStatRangeOn] = useState<Record<string, boolean>>({});
  const [statEdges, setStatEdges] = useState<Record<string, {x0: number; x1: number} | null>>({});
  const [statSamples, setStatSamples] = useState<Record<string, TimedSample[]>>({});
  const statCache = useRef(new Map<string, TimedSample[]>());
  const [hiddenPanelIds, setHiddenPanelIds] = useState<string[]>([]);
  const [copiedPanels, setCopiedPanels] = useState<PanelSpec[]>([]);
  const [maximizedPanelId, setMaximizedPanelId] = useState<string | undefined>();
  const [panelOrder, setPanelOrder] = useState<string[]>([]);
  const [dragOverPanelId, setDragOverPanelId] = useState<string | undefined>();
  const copySerial = useRef(0);
  const appliedFitToken = useRef(0);
  const skipChromePersist = useRef(true);

  // Restore per-canvas chrome when switching tabs — do not wipe sibling bags.
  useEffect(() => {
    const view = useWorkspaceStore.getState().canvasViews[activeChartTabId] || emptyCanvasView();
    skipChromePersist.current = true;
    setHiddenPanelIds([...view.hiddenPanelIds]);
    setPanelOrder([...view.panelOrder]);
    setMaximizedPanelId(view.maximizedPanelId);
    setCopiedPanels([]);
    setDragOverPanelId(undefined);
    copySerial.current = 0;
  }, [activeChartTabId]);

  useEffect(() => {
    if (skipChromePersist.current) {
      skipChromePersist.current = false;
      return;
    }
    patchActiveCanvasView({
      hiddenPanelIds,
      panelOrder,
      maximizedPanelId,
    });
  }, [hiddenPanelIds, maximizedPanelId, panelOrder, patchActiveCanvasView]);

  useEffect(() => {
    let cancelled = false;
    const next: Record<string, TimedSample[]> = {};
    const pending: Array<Promise<void>> = [];
    for (const panel of panels) {
      if (panel.kind !== "waveform" || !panel.statistics || panel.view === "follow") continue;
      const channelId = statSeries[panel.id];
      const frame = panel.frame;
      if (!channelId || !frame || !onStatSamples) continue;
      const count = frame.last_sample_index - frame.first_sample_index + 1;
      if (count < 1) continue;
      const key = `${statRevision || ""}:${panel.id}:${channelId}:${frame.first_sample_index}:${count}`;
      const cached = statCache.current.get(key);
      if (cached) {
        next[panel.id] = cached;
        continue;
      }
      const first = frame.first_sample_index;
      pending.push(onStatSamples(channelId, first, count).then(samples => {
        if (cancelled) return;
        statCache.current.set(key, samples);
        next[panel.id] = samples;
      }).catch(() => {
        if (!cancelled) next[panel.id] = [];
      }));
    }
    void Promise.all(pending).then(() => {
      if (cancelled) return;
      setStatSamples(current => {
        const keys = Object.keys(next);
        const same = keys.length === Object.keys(current).length
          && keys.every(key => current[key] === next[key]);
        return same ? current : next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [onStatSamples, panels, statRevision, statSeries]);

  useEffect(() => {
    onViewActions?.({
      fitAll: () => {
        for (const handle of Object.values(hostRefs.current)) handle?.fit();
      },
      useCurrentView: () => {
        const bounds = (hostRefs.current["board-0"] ?? hostRefs.current.time)?.bounds();
        if (!bounds || !rangeBounds) return;
        const from = Math.max(rangeBounds.first, Math.ceil(bounds.first));
        const to = Math.min(rangeBounds.end - 1, Math.floor(bounds.last));
        setAnalysisRange({
          first: from,
          count: Math.max(1, Math.min(rangeBounds.limit, to - from + 1)),
        });
      },
    });
  }, [onViewActions, rangeBounds, setAnalysisRange]);

  const seriesSignature = useMemo(
    () => panels
      .filter(panel => panel.kind === "waveform")
      .map(panel => panel.series.map(item => item.name || "").join("+"))
      .join("|"),
    [panels],
  );

  useEffect(() => {
    // Channel toggles share one plot; refit so mixed units rescale the Y axis.
    const id = window.setTimeout(() => {
      for (const handle of Object.values(hostRefs.current)) handle?.fit();
    }, 0);
    return () => window.clearTimeout(id);
  }, [seriesSignature]);

  useEffect(() => {
    if (!fitViewToken || fitViewToken === appliedFitToken.current) return;
    appliedFitToken.current = fitViewToken;
    const id = window.setTimeout(() => {
      for (const handle of Object.values(hostRefs.current)) handle?.fit();
    }, 0);
    return () => window.clearTimeout(id);
  }, [fitViewToken]);

  const workingPanels = useMemo(() => {
    const base = panels.length
      ? panels
      : [{
        id: "empty",
        kind: "waveform" as const,
        title: "主图",
        frame: null,
        series: [] as WaveformSeries[],
        emptyHint: mode === "metrics"
          ? "指标结果在下方结果栏"
          : "从左侧打开数据集或运行分析",
      }];
    let ordered = base;
    if (copiedPanels.length) {
      ordered = [...base];
      for (const copy of copiedPanels) {
        const sourceId = copy.id.replace(/__copy_\d+$/, "");
        const at = ordered.findIndex(panel => panel.id === sourceId);
        if (at >= 0) ordered.splice(at + 1, 0, copy);
        else ordered.push(copy);
      }
    }
    return applyPanelOrder(ordered, panelOrder);
  }, [copiedPanels, mode, panelOrder, panels]);

  const openPanels = useMemo(
    () => workingPanels.filter(panel => !hiddenPanelIds.includes(panel.id)),
    [hiddenPanelIds, workingPanels],
  );

  const layoutCapacity = panelLimit(chartLayout);
  const overflowPanels = useMemo(() => {
    if (maximizedPanelId) return [] as PanelSpec[];
    return openPanels.slice(layoutCapacity);
  }, [layoutCapacity, maximizedPanelId, openPanels]);

  const visiblePanels = useMemo(() => {
    if (maximizedPanelId) {
      const maximized = openPanels.find(panel => panel.id === maximizedPanelId);
      if (maximized) return [maximized];
    }
    return openPanels.slice(0, layoutCapacity);
  }, [layoutCapacity, maximizedPanelId, openPanels]);

  const fitLayoutForCount = (count: number): ChartLayoutTemplate => {
    if (count <= 1) return "single";
    if (count === 2) return chartLayout === "split" ? "split" : "stack";
    return "grid";
  };

  const selection = useMemo(()=>overview.frame
    ? {
      from: analysisRange.first,
      to: analysisRange.first + analysisRange.count - 1,
    }
    : null, [overview.frame,analysisRange]);

  const closePanel = (panelId: string) => {
    setHiddenPanelIds(ids => (ids.includes(panelId) ? ids : [...ids, panelId]));
    if (maximizedPanelId === panelId) setMaximizedPanelId(undefined);
    setCopiedPanels(items => items.filter(item => item.id !== panelId));
    setPanelOrder(order => order.filter(id => id !== panelId));
  };

  const copyPanel = (panel: PanelSpec) => {
    copySerial.current += 1;
    const next = clonePanel(panel, copySerial.current);
    setCopiedPanels(items => [...items, next]);
    setMaximizedPanelId(undefined);
    const baseIds = openPanels.map(item => item.id);
    const insertAt = Math.max(0, baseIds.indexOf(panel.id) + 1);
    const nextIds = [...baseIds];
    nextIds.splice(insertAt, 0, next.id);
    setPanelOrder(nextIds);
    if (nextIds.length > 2) setChartLayout("grid");
    else if (chartLayout === "single") setChartLayout("stack");
  };

  const movePanel = (panelId: string, delta: -1 | 1) => {
    const ids = openPanels.map(panel => panel.id);
    const next = moveId(ids, panelId, delta);
    if (next === ids) return;
    setPanelOrder(next);
  };

  const dropPanel = (fromId: string, toId: string) => {
    const ids = openPanels.map(panel => panel.id);
    setPanelOrder(reorderIds(ids, fromId, toId));
    setDragOverPanelId(undefined);
  };

  const exportPanelImage = (panelId: string, panelTitle: string) => {
    const canvas = document.querySelector(
      `.chart-panel[data-panel-id="${CSS.escape(panelId)}"] canvas`,
    ) as HTMLCanvasElement | null;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `servobuddy-${panelTitle.replace(/\s+/g, "-")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const statsLine = (panel: WaveformPanel): string => {
    if (!panel.statistics || panel.view === "follow") return "";
    const channelId = statSeries[panel.id];
    const samples = channelId ? statSamples[panel.id] : undefined;
    if (!channelId || !samples) return "";
    const series = panel.series.find(item => item.channelId === channelId);
    const rangeOn = !!statRangeOn[panel.id];
    const edges = statEdges[panel.id];
    if (rangeOn && !edges) return "";
    const start = rangeOn && edges ? frameSeconds(panel, edges.x0) : 0;
    const end = rangeOn && edges ? frameSeconds(panel, edges.x1) : 0;
    if (rangeOn && (start == null || end == null)) return "";
    return formatAnalogStats(
      series?.name || channelId,
      analogInterval(samples, start ?? 0, end ?? 0, rangeOn),
    );
  };
  const statsReadout = panels
    .filter((panel): panel is WaveformPanel => panel.kind === "waveform")
    .map(statsLine)
    .filter(Boolean)
    .join(" | ");

  return (
    <section className="chart-workspace" aria-label="图形工作区">
      <div className="canvas-toolbar">
      <div className="chart-tabs" title={subtitle} role="tablist" aria-label="分析页签">
        {chartTabs.map(tab => (
          <div key={tab.id} className="chart-tab">
            <button
              type="button"
              role="tab"
              title={tab.kind === "result"
                ? `${tab.label} · ${tab.resultId}`
                : tab.kind === "dataset"
                  ? `${tab.label} · ${tab.datasetId}`
                  : subtitle}
              aria-selected={activeChartTabId === tab.id}
              onClick={() => setActiveChartTab(tab.id)}
            >
              {tab.label}
            </button>
            {tab.kind === "result" || tab.kind === "dataset" ? (
              <button
                type="button"
                className="chart-tab-close"
                aria-label={`关闭 ${tab.label}`}
                onClick={() => closeChartTab(tab.id)}
              >
                ×
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <header className="chart-workspace-head">
        <h1 title={subtitle}>{title}</h1>
        {maximizedPanelId ? (
          <div className="chart-head-actions">
            <button type="button" onClick={() => setMaximizedPanelId(undefined)}>
              还原分屏
            </button>
          </div>
        ) : null}
      </header>
      </div>

      {overflowPanels.length || hiddenPanelIds.length ? (
        <div className="panel-overflow-banner" role="status">
          {overflowPanels.length ? (
            <span>
              另有 {overflowPanels.length} 个图表面板未显示
              （{overflowPanels.map(panel => panel.title).join("、")}）
            </span>
          ) : null}
          {overflowPanels.length ? (
            <button
              type="button"
              onClick={() => setChartLayout(fitLayoutForCount(openPanels.length))}
            >
              切换布局以显示全部
            </button>
          ) : null}
          {hiddenPanelIds.length ? (
            <button
              type="button"
              onClick={() => {
                setHiddenPanelIds([]);
                setChartLayout(fitLayoutForCount(workingPanels.length));
              }}
            >
              恢复已关闭面板（{hiddenPanelIds.length}）
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        className={`chart-grid layout-${maximizedPanelId ? "single" : chartLayout}${
          maximizedPanelId ? " is-maximized" : ""
        }`}
      >
        {visiblePanels.map((panel, index) => (
          <article
            key={panel.id}
            className={`chart-panel${dragOverPanelId === panel.id ? " is-drop-target" : ""}`}
            data-panel-id={panel.id}
            data-source={panel.kind === "waveform" && panel.replay ? "replay" : panel.id === "live-monitor" ? "live" : undefined}
            data-selected={selectedPanel === panel.id}
            onClick={event => {
              if ((event.target as HTMLElement).closest("button")) return;
              if (onPanelSelect) onPanelSelect(panel.id.split("__copy_")[0]);
              else setInspectorContext("chart");
            }}
            onDragOver={event => {
              event.preventDefault();
              setDragOverPanelId(panel.id);
            }}
            onDragLeave={() => {
              setDragOverPanelId(current => (current === panel.id ? undefined : current));
            }}
            onDrop={event => {
              event.preventDefault();
              const fromId = event.dataTransfer.getData("text/panel-id");
              if (fromId) dropPanel(fromId, panel.id);
            }}
          >
            <div className="chart-panel-head">
              <div className="chart-panel-title">
                <button
                  type="button"
                  className="chart-panel-drag"
                  draggable={!maximizedPanelId}
                  aria-label={`拖动排序 ${panel.title}`}
                  title="拖动以调整面板顺序"
                  onClick={event => event.stopPropagation()}
                  onDragStart={event => {
                    event.dataTransfer.setData("text/panel-id", panel.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDragOverPanelId(undefined)}
                >
                  ⋮⋮
                </button>
                <strong title={panel.title}>{panel.title}</strong>
                {panel.kind === "waveform" && panel.replay?.integrity && panel.replay.integrity !== "complete" ? (
                  <span className="replay-warning" role="status">完整性 {panel.replay.integrity}</span>
                ) : null}
              </div>
              <div className="chart-panel-actions">
                {panel.kind === "waveform" && panel.replay ? (
                  <label className="replay-seek">
                    <span className="replay-badge" data-source="replay">回放</span>
                    <input
                      type="range"
                      aria-label="回放时间"
                      min={panel.replay.first}
                      max={Math.max(panel.replay.first, panel.replay.end - 1)}
                      step={1}
                      disabled={panel.replay.end <= panel.replay.first}
                      value={Math.min(
                        Math.max(panel.replay.cursor, panel.replay.first),
                        Math.max(panel.replay.first, panel.replay.end - 1),
                      )}
                      onChange={event => onReplayCursor?.(Number(event.target.value))}
                    />
                    <span className="replay-seek-time">{frameTime(panel, panel.replay.cursor) || "—"}</span>
                  </label>
                ) : null}
                {panel.kind === "waveform" && panel.markers ? (
                  <span className="marker-toggles" role="group" aria-label="游标">
                    {(["x0", "x1"] as const).map(which => (
                      <label key={which}>
                        <input
                          type="checkbox"
                          aria-label={`${which} marker`}
                          disabled={panel.view === "follow"}
                          checked={markerState[panel.id]?.[which] != null}
                          onChange={event => {
                            hostRefs.current[panel.id]?.setMarker(which, event.target.checked);
                          }}
                        />
                        {which}
                      </label>
                    ))}
                  </span>
                ) : null}
                {panel.kind === "waveform" && panel.statistics ? (
                  <span className="interval-stats-controls">
                    <label>
                      统计
                      <select
                        aria-label="统计"
                        disabled={panel.view === "follow" || !panel.series.some(item => item.channelId)}
                        value={statSeries[panel.id] || ""}
                        onChange={event => {
                          const value = event.target.value;
                          setStatSeries(current => ({...current, [panel.id]: value}));
                          if (!value) setStatRangeOn(current => ({...current, [panel.id]: false}));
                        }}
                      >
                        <option value="">关</option>
                        {panel.series.map(item => (
                          item.channelId ? (
                            <option key={item.channelId} value={item.channelId}>
                              {item.name || item.channelId}
                            </option>
                          ) : null
                        ))}
                      </select>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        aria-label="选择区间"
                        disabled={panel.view === "follow" || !statSeries[panel.id]}
                        checked={!!statRangeOn[panel.id] && panel.view !== "follow"}
                        onChange={event => {
                          setStatRangeOn(current => ({...current, [panel.id]: event.target.checked}));
                        }}
                      />
                      选择区间
                    </label>
                  </span>
                ) : null}
                <span className="mode-pill" title={PRESENTATION_LABEL[mode]}>
                  {PRESENTATION_LABEL[mode]}
                </span>
                <button
                  type="button"
                  aria-label={`最大化 ${panel.title}`}
                  title="最大化"
                  onClick={event => {
                    event.stopPropagation();
                    setMaximizedPanelId(panel.id);
                    setInspectorContext("chart");
                  }}
                >
                  最大化
                </button>
                <PanelMoreMenu label={`${panel.title} 更多操作`}>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`上移 ${panel.title}`}
                    disabled={Boolean(maximizedPanelId) || index === 0}
                    onClick={() => movePanel(panel.id, -1)}
                  >
                    上移
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`下移 ${panel.title}`}
                    disabled={Boolean(maximizedPanelId) || index >= visiblePanels.length - 1}
                    onClick={() => movePanel(panel.id, 1)}
                  >
                    下移
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`复制 ${panel.title}`}
                    title="复制面板（仅视图，不新建分析结果）"
                    onClick={() => {
                      copyPanel(panel);
                      setInspectorContext("chart");
                    }}
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`导出 ${panel.title}`}
                    title="导出图片"
                    onClick={() => exportPanelImage(panel.id, panel.title)}
                  >
                    导出
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`关闭 ${panel.title}`}
                    title="关闭面板（不删除数据）"
                    onClick={() => closePanel(panel.id)}
                  >
                    关闭
                  </button>
                </PanelMoreMenu>
              </div>
            </div>
            <div className="chart-panel-body chart-canvas-body">
              {panel.kind === "measurement" ? (
                <MeasuredPlot data={panel.data} title={panel.title}/>
              ) : panel.kind === "spectrogram" && panel.frames.length ? (
                <div className="spectrogram-panel">
                  <SpectrogramHost
                    frames={panel.frames}
                    metrics={panel.metrics}
                    aria-label={panel.title}
                  />
                  <p className="spectrogram-note muted">{spectrogramNote(panel.frames, panel.metrics)}</p>
                </div>
              ) : panel.kind === "waveform" && panel.frame && panel.series.length ? (
                <>
                  <WaveformHost
                    ref={handle => {
                      hostRefs.current[panel.id] = handle;
                    }}
                    frame={panel.frame}
                    series={panel.series}
                    highlight={panel.id === "time" || panel.id === "board-0" || panel.id.startsWith("time__") ? selection : null}
                    axisLabel={panel.axisLabel}
                    view={panel.view}
                    markers={panel.markers}
                    stats={!!statRangeOn[panel.id] && panel.view !== "follow"}
                    playhead={panel.replay?.cursor ?? null}
                    aria-label={panel.title}
                    onMarkers={markers => {
                      setMarkerState(current => ({...current, [panel.id]: markers}));
                      const text = formatMarkers(panel, markers);
                      setCursorReadout(text || "停止后勾选 x0、x1");
                      onCursorReadout?.(text);
                    }}
                    onStatsRange={range => {
                      setStatEdges(current => {
                        const prev = current[panel.id];
                        if (prev === range) return current;
                        if (prev && range && prev.x0 === range.x0 && prev.x1 === range.x1) return current;
                        return {...current, [panel.id]: range};
                      });
                    }}
                    onCursor={index => {
                      const text = formatCursor(index, panel);
                      setCursorReadout(text);
                      onCursorReadout?.(text);
                    }}
                  />
                  {onSeriesSelect && panel.series.some(item => item.channelId) ? (
                    <div className="series-legend" aria-label="曲线图例">
                      {panel.series.map(item => (
                        item.channelId ? (
                          <button
                            key={item.channelId}
                            type="button"
                            className={`series-legend-item${focusedChannelId === item.channelId ? " is-focused" : ""}`}
                            style={{"--trace": item.color} as CSSProperties}
                            title="定位左侧通道"
                            aria-label={`定位通道 ${item.name || item.channelId}`}
                            onClick={() => onSeriesSelect(item.channelId!)}
                          >
                            {item.name || item.channelId}
                          </button>
                        ) : null
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="empty">
                  <strong>等待数据</strong>
                  <small>{panel.emptyHint || "暂无曲线"}</small>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      <div className="range-strip">
        <div className="overview-wrap">
          <OverviewHost
            frame={overview.frame}
            series={overview.series}
            selection={selection}
            onChange={(first, count) => {
              if (!rangeBounds) return;
              const start = Math.max(rangeBounds.first, Math.min(rangeBounds.end - 1, Math.round(first)));
              setAnalysisRange({
                first: start,
                count: Math.max(1, Math.min(Math.round(count), rangeBounds.limit, rangeBounds.end - start)),
              });
            }}
          />
        </div>
        <div
          className="cursor-readout muted"
          title={cursorReadout}
          aria-live="polite"
          data-cursor={cursorReadout.startsWith("#") || cursorReadout.startsWith("x0") ? cursorReadout : ""}
        >{cursorReadout}</div>
        {statsReadout ? (
          <div className="cursor-readout interval-stats" title={statsReadout} data-interval-stats={statsReadout}>
            {statsReadout}
          </div>
        ) : null}
        {onSelectFullRange ? (
          <button type="button" className="overview-full-btn" title="选择工具允许的全部样本" onClick={() => onSelectFullRange()}>
            全选区
          </button>
        ) : null}
      </div>
    </section>
  );
}
