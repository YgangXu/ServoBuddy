import {MeasuredPlot, type Measurement} from "./MeasuredPlot";
import {useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {
  PRESENTATION_LABEL,
  chartLayoutForMode,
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
import {useWorkspaceStore} from "@/core/workspace/store";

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

interface Props {
  title: string;
  subtitle: string;
  mode: PresentationMode;
  allowedModes?: PresentationMode[];
  panels: PanelSpec[];
  onPanelSelect?: (id:string) => void;
  selectedPanel?: string;
  overview: {
    frame: DisplayFrame | null;
    series: WaveformSeries[];
  };
  rangeBounds?: {first: number; end: number; total: number; limit: number} | null;
  onSelectFullRange?: () => void;
}

const LAYOUT_LABEL: Record<ChartLayoutTemplate, string> = {
  single: "单图",
  stack: "上下",
  split: "左右",
  grid: "四宫格",
};

const LAYOUT_OPTIONS: ChartLayoutTemplate[] = ["single", "stack", "split", "grid"];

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

function formatCursor(index: number, panel: WaveformPanel): string {
  const parts = panel.series.map(series => {
    const point = nearestPoint(series, index);
    if (!point || point.min == null || point.max == null) {
      return `${series.name || "通道"}=—`;
    }
    if (point.min === point.max) {
      return `${series.name || "通道"}=${Number(point.min).toPrecision(6)}`;
    }
    return `${series.name || "通道"}=${Number(point.min).toPrecision(5)}…${Number(point.max).toPrecision(5)}`;
  });
  const axis = panel.axisLabel?.(index);
  return [`#${index}`, axis, ...parts].filter(Boolean).join(" · ");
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
  allowedModes = [],
  panels,
  onPanelSelect,
  selectedPanel,
  overview,
  rangeBounds,
  onSelectFullRange,
}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const setPresentationOverride = useWorkspaceStore(state => state.setPresentationOverride);
  const chartTabs = useWorkspaceStore(state => state.chartTabs);
  const activeChartTabId = useWorkspaceStore(state => state.activeChartTabId);
  const setActiveChartTab = useWorkspaceStore(state => state.setActiveChartTab);
  const closeChartTab = useWorkspaceStore(state => state.closeChartTab);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const hostRefs = useRef<Record<string, WaveformHostHandle | null>>({});
  const [cursorReadout, setCursorReadout] = useState("点击波形查看光标处数值");
  const [hiddenPanelIds, setHiddenPanelIds] = useState<string[]>([]);
  const [copiedPanels, setCopiedPanels] = useState<PanelSpec[]>([]);
  const [maximizedPanelId, setMaximizedPanelId] = useState<string | undefined>();
  const [panelOrder, setPanelOrder] = useState<string[]>([]);
  const [dragOverPanelId, setDragOverPanelId] = useState<string | undefined>();
  const copySerial = useRef(0);

  useEffect(() => {
    setHiddenPanelIds([]);
    setCopiedPanels([]);
    setMaximizedPanelId(undefined);
    setPanelOrder([]);
    setDragOverPanelId(undefined);
    copySerial.current = 0;
  }, [activeChartTabId]);

  const modeOptions = useMemo(() => {
    const unique = new Set<PresentationMode>([mode, ...allowedModes]);
    return [...unique];
  }, [allowedModes, mode]);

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
          ? "仅计算指标：结果在底部结果表"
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

  return (
    <section className="chart-workspace" aria-label="图形工作区">
      <div className="canvas-toolbar">
      <div className="chart-tabs" title={subtitle} role="tablist" aria-label="分析页签">
        {chartTabs.map(tab => (
          <div key={tab.id} className="chart-tab">
            <button
              type="button"
              role="tab"
              title={tab.kind==="result" ? tab.label+" · "+tab.resultId : subtitle}
              aria-selected={activeChartTabId === tab.id}
              onClick={() => setActiveChartTab(tab.id)}
            >
              {tab.label}
            </button>
            {tab.kind === "result" ? (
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
        <div className="chart-head-actions">
          <div className="chart-layout-tools" role="group" aria-label="展示模式">
            {modeOptions.map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                title={PRESENTATION_LABEL[option]}
                onClick={() => {
                  setPresentationOverride(option);
                  setChartLayout(chartLayoutForMode(option));
                  setMaximizedPanelId(undefined);
                }}
              >
                {PRESENTATION_LABEL[option]}
              </button>
            ))}
          </div>
          <div className="chart-layout-tools" role="group" aria-label="布局模板">
            {LAYOUT_OPTIONS.map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={chartLayout === option && !maximizedPanelId}
                title={LAYOUT_LABEL[option]}
                onClick={() => {
                  setChartLayout(option);
                  setMaximizedPanelId(undefined);
                }}
              >
                {LAYOUT_LABEL[option]}
              </button>
            ))}
          </div>
          {maximizedPanelId ? (
            <button type="button" onClick={() => setMaximizedPanelId(undefined)}>
              还原分屏
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              for (const panel of visiblePanels) {
                if (panel.kind === "waveform") hostRefs.current[panel.id]?.fit();
              }
            }}
          >
            适应窗口
          </button>
        </div>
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
              </div>
              <div className="chart-panel-actions">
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
                <WaveformHost
                  ref={handle => {
                    hostRefs.current[panel.id] = handle;
                  }}
                  frame={panel.frame}
                  series={panel.series}
                  highlight={panel.id === "time" || panel.id === "board-0" || panel.id.startsWith("time__") ? selection : null}
                  axisLabel={panel.axisLabel}
                  aria-label={panel.title}
                  onCursor={index => setCursorReadout(formatCursor(index, panel))}
                />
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
              const start=Math.max(rangeBounds.first,Math.min(rangeBounds.end-1,Math.round(first)));
              setAnalysisRange({first:start,count:Math.max(1,Math.min(Math.round(count),rangeBounds.limit,rangeBounds.end-start))});
            }}
          />
        </div>
        <div className="cursor-readout muted" title={cursorReadout} aria-live="polite">{cursorReadout}</div>
        <div className="range-controls" role="group" aria-label="分析范围">
          <label className="field">
            <span>起始样本</span>
            <input
              type="number"
              min={rangeBounds?.first ?? 0}
              max={rangeBounds ? rangeBounds.end - 1 : undefined}
              value={analysisRange.first}
              onChange={event => {
                const first = Math.min((rangeBounds?.end ?? Number.MAX_SAFE_INTEGER)-1,
                  Math.max(rangeBounds?.first ?? 0, Math.trunc(Number(event.target.value) || 0)));
                const available = rangeBounds
                  ? Math.max(1, rangeBounds.end - first)
                  : analysisRange.count;
                const limit = rangeBounds?.limit ?? available;
                setAnalysisRange({
                  first,
                  count: Math.min(analysisRange.count, available, limit),
                });
              }}
            />
          </label>
          <label className="field">
            <span>样本数量</span>
            <input
              type="number"
              min={1}
              max={rangeBounds?.limit}
              value={analysisRange.count}
              onChange={event => {
                const available = rangeBounds
                  ? Math.max(1, rangeBounds.end - analysisRange.first)
                  : Number(event.target.value) || 1;
                const limit = rangeBounds?.limit ?? available;
                setAnalysisRange({
                  first: analysisRange.first,
                  count: Math.max(1, Math.min(limit, available, Math.trunc(Number(event.target.value) || 1))),
                });
              }}
            />
          </label>
          <button type="button" title="选择工具允许的全部样本" disabled={!onSelectFullRange} onClick={() => onSelectFullRange?.()}>
            全部样本
          </button>
          <button
            type="button"
            title="将当前缩放后的时域视图设为分析范围"
            disabled={!rangeBounds}
            onClick={() => {
              const bounds = (hostRefs.current["board-0"] ?? hostRefs.current.time)?.bounds();
              if (!bounds || !rangeBounds) return;
              const from = Math.max(rangeBounds.first, Math.ceil(bounds.first));
              const to = Math.min(rangeBounds.end - 1, Math.floor(bounds.last));
              setAnalysisRange({
                first: from,
                count: Math.max(1, Math.min(rangeBounds.limit, to - from + 1)),
              });
            }}
          >
            当前视图
          </button>
          {rangeBounds ? (
            <span className="range-hint muted">
              {analysisRange.count} / {rangeBounds.total} 样本
              {analysisRange.count === rangeBounds.limit && analysisRange.count < rangeBounds.total
                ? ` · 当前工具单次最多 ${rangeBounds.limit} 样本`
                : ""}
            </span>
          ) : (
            <span className="range-hint muted">打开数据集后自动选择全部样本。</span>
          )}
        </div>
      </div>
    </section>
  );
}
