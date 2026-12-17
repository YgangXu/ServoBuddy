import {PRESENTATION_LABEL} from "@/core/tool-runtime/presentation";
import {WaveformHost} from "@/core/visualization/WaveformHost";
import {OverviewHost} from "@/core/visualization/OverviewHost";
import type {PresentationMode} from "@/shared/types/analysis";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import {useWorkspaceStore} from "@/core/workspace/store";

interface PanelSpec {
  id: string;
  title: string;
  frame: DisplayFrame | null;
  series: WaveformSeries[];
  emptyHint?: string;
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
}

export function ChartWorkspace({title, subtitle, mode, panels, overview}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);

  const visiblePanels = panels.length
    ? panels.slice(0, chartLayout === "single" ? 1 : chartLayout === "grid" ? 4 : 2)
    : [{
      id: "empty",
      title: "主图",
      frame: null,
      series: [],
      emptyHint: "从左侧打开 Dataset / DerivedSignal，或运行分析生成结果图。",
    }];

  const selection = overview.frame
    ? {
      from: analysisRange.first,
      to: analysisRange.first + analysisRange.count - 1,
    }
    : null;

  return (
    <section className="chart-workspace" aria-label="图形工作区">
      <header className="chart-workspace-head">
        <div>
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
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
              {panel.frame && panel.series.length ? (
                <WaveformHost
                  frame={panel.frame}
                  series={panel.series}
                  highlight={selection}
                  aria-label={panel.title}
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
        <OverviewHost
          frame={overview.frame}
          series={overview.series}
          selection={selection}
          onChange={(first, count) => setAnalysisRange({first, count})}
        />
        <label className="field">
          <span>起始样本</span>
          <input
            type="number"
            min={0}
            value={analysisRange.first}
            onChange={event => setAnalysisRange({
              first: Number(event.target.value) || 0,
              count: analysisRange.count,
            })}
          />
        </label>
        <label className="field">
          <span>样本数量</span>
          <input
            type="number"
            min={1}
            value={analysisRange.count}
            onChange={event => setAnalysisRange({
              first: analysisRange.first,
              count: Math.max(1, Number(event.target.value) || 1),
            })}
          />
        </label>
      </div>
    </section>
  );
}
