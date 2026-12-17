import {
  LAYOUT_LABELS,
  chartPaneShowsSpectrum,
  type ChartLayoutTemplate,
} from "@/core/workspace/inspectorModel";
import {useWorkspaceStore} from "@/core/workspace/store";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import type {AnalysisResultView} from "@/shared/types/analysis";

interface Props {
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
}

/** 图形：display attributes for the selected chart — not algorithm calculation. */
export function ChartPane({tool, result}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const spectralColumn = useWorkspaceStore(state => state.spectralColumn);
  const setSpectralColumn = useWorkspaceStore(state => state.setSpectralColumn);
  const showSpectrum = chartPaneShowsSpectrum({
    chartType: tool?.presentation.chartType,
    analysisType: result?.analysisType,
  });

  return (
    <>
      <section>
        <h3>画布布局</h3>
        <label className="field">
          <span>布局</span>
          <select
            aria-label="画布布局"
            value={chartLayout}
            onChange={event => setChartLayout(event.target.value as ChartLayoutTemplate)}
          >
            {(Object.keys(LAYOUT_LABELS) as ChartLayoutTemplate[]).map(key => (
              <option key={key} value={key}>{LAYOUT_LABELS[key]}</option>
            ))}
          </select>
        </label>
        <p className="muted">也可在画布工具条切换布局与适应窗口。</p>
      </section>
      {showSpectrum ? (
        <section>
          <h3>频谱显示</h3>
          <label className="field">
            <span>第二频谱列</span>
            <select
              aria-label="第二频谱列"
              value={spectralColumn}
              onChange={event => setSpectralColumn(Number(event.target.value))}
            >
              <option value={2}>功率谱密度</option>
              <option value={3}>幅值谱密度</option>
              <option value={4}>相位</option>
            </select>
          </label>
        </section>
      ) : null}
      <section>
        <h3>显示提示</h3>
        <p className="muted">
          曲线颜色跟随左侧通道选择；详细光标读数在中央图表上。
          坐标轴范围与线型的细粒度编辑后续补齐。
        </p>
      </section>
    </>
  );
}
