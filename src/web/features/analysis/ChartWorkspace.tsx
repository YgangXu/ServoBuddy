import {PRESENTATION_LABEL} from "@/core/tool-runtime/presentation";
import type {PresentationMode} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  title: string;
  subtitle: string;
  mode: PresentationMode;
  seriesLabels: string[];
}

export function ChartWorkspace({title, subtitle, mode, seriesLabels}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);

  const panels = chartLayout === "single" ? 1
    : chartLayout === "grid" ? 4
      : 2;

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
        {Array.from({length: panels}, (_, index) => (
          <article
            key={index}
            className="chart-panel"
            onClick={() => setInspectorContext("chart")}
          >
            <div className="chart-panel-head">
              <strong>{index === 0 ? "主图" : `图 ${index + 1}`}</strong>
              <span className="mode-pill">{PRESENTATION_LABEL[mode]}</span>
            </div>
            <div className="chart-panel-body">
              {seriesLabels.length ? (
                <ul>
                  {seriesLabels.map(label => <li key={label}>{label}</li>)}
                </ul>
              ) : (
                <div className="empty">
                  <strong>等待数据</strong>
                  <small>从左侧打开 Dataset / DerivedSignal，或运行分析生成结果图。</small>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      <div className="range-strip">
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
        <p className="muted">总览条拖选将在 Waveform Adapter 接入后替换手填范围。</p>
      </div>
    </section>
  );
}
