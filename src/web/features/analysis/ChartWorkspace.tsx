import {useMemo, useRef, useState} from "react";
import {PRESENTATION_LABEL} from "@/core/tool-runtime/presentation";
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
import {useWorkspaceStore} from "@/core/workspace/store";
import {
  clampAnalysisRange,
  formatRangeHint,
  fullRangeForTool,
  toolLimit,
} from "./rangeLimits";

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

export type PanelSpec = WaveformPanel | SpectrogramPanel;

interface SampleSpan {
  first: number;
  end: number;
  time_base?: {t0_ns: number; period_ns: number};
}

interface Props {
  title: string;
  subtitle: string;
  mode: PresentationMode;
  panels: PanelSpec[];
  overview: {
    frame: DisplayFrame | null;
    series: WaveformSeries[];
  };
  /** Open dataset sample span for clamping + hints. */
  sampleSpan?: SampleSpan | null;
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

export function ChartWorkspace({title, subtitle, mode, panels, overview, sampleSpan = null}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const toolId = useWorkspaceStore(state => state.toolId);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const hostRefs = useRef<Record<string, WaveformHostHandle | null>>({});
  const [cursorReadout, setCursorReadout] = useState("点击波形查看光标处数值");

  const limit = toolLimit(toolId);

  const applyRange = (first: number, count: number) => {
    if (!sampleSpan) {
      setAnalysisRange({first, count: Math.max(1, count)});
      return;
    }
    setAnalysisRange(clampAnalysisRange(first, count, sampleSpan, limit));
  };

  const visiblePanels = useMemo(() => {
    if (!panels.length) {
      return [{
        id: "empty",
        kind: "waveform" as const,
        title: "主图",
        frame: null,
        series: [] as WaveformSeries[],
        emptyHint: "从左侧打开 Dataset / DerivedSignal，或运行分析生成结果图。",
      }];
    }
    const panelLimit = chartLayout === "single" ? 1 : chartLayout === "grid" ? 4 : 2;
    return panels.slice(0, panelLimit);
  }, [chartLayout, panels]);

  const selection = overview.frame
    ? {
      from: analysisRange.first,
      to: analysisRange.first + analysisRange.count - 1,
    }
    : null;

  const rangeHint = formatRangeHint(
    analysisRange.first,
    analysisRange.count,
    sampleSpan,
    sampleSpan?.time_base,
    limit,
  );

  return (
    <section className="chart-workspace" aria-label="图形工作区">
      <header className="chart-workspace-head">
        <div>
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
        <div className="chart-head-actions">
          <div className="chart-layout-tools" role="group" aria-label="图形布局">
            {([
              ["single", "单图"],
              ["stack", "上下"],
              ["split", "左右"],
              ["grid", "四宫格"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={chartLayout === id}
                onClick={() => setChartLayout(id)}
              >
                {label}
              </button>
            ))}
          </div>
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

      <div className={`chart-grid layout-${chartLayout}`}>
        {visiblePanels.map(panel => (
          <article
            key={panel.id}
            className="chart-panel"
            onClick={() => setInspectorContext("chart")}
          >
            <div className="chart-panel-head">
              <strong>{panel.title}</strong>
              <span className="mode-pill">{PRESENTATION_LABEL[mode]}</span>
            </div>
            <div className="chart-panel-body chart-canvas-body">
              {panel.kind === "spectrogram" && panel.frames.length ? (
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
                  highlight={panel.id === "time" ? selection : null}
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

      <div className="cursor-readout muted" aria-live="polite">{cursorReadout}</div>

      <div className="range-strip">
        <OverviewHost
          frame={overview.frame}
          series={overview.series}
          selection={selection}
          onChange={(first, count) => applyRange(first, count)}
        />
        <label className="field">
          <span>起始样本</span>
          <input
            type="number"
            min={sampleSpan?.first ?? 0}
            value={analysisRange.first}
            onChange={event => applyRange(
              Number(event.target.value) || 0,
              analysisRange.count,
            )}
          />
        </label>
        <label className="field">
          <span>样本数量</span>
          <input
            type="number"
            min={1}
            max={limit}
            value={analysisRange.count}
            onChange={event => applyRange(
              analysisRange.first,
              Math.max(1, Number(event.target.value) || 1),
            )}
          />
        </label>
        <div className="range-actions">
          <button
            type="button"
            disabled={!sampleSpan}
            onClick={() => {
              if (!sampleSpan) return;
              const next = fullRangeForTool(sampleSpan, toolId);
              applyRange(next.first, next.count);
            }}
          >
            全部样本
          </button>
          <button
            type="button"
            disabled={!sampleSpan}
            onClick={() => {
              const bounds = hostRefs.current.time?.bounds();
              if (!bounds || !sampleSpan) return;
              const from = Math.ceil(bounds.first);
              const to = Math.floor(bounds.last);
              applyRange(from, Math.max(1, to - from + 1));
            }}
          >
            当前视图
          </button>
        </div>
        <p className="range-hint muted" aria-live="polite">{rangeHint}</p>
      </div>
    </section>
  );
}
