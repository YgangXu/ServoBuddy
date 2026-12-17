import {
  LAYOUT_LABELS,
  chartPaneShowsSpectrum,
  type ChartLayoutTemplate,
} from "@/core/workspace/inspectorModel";
import {useWorkspaceStore} from "@/core/workspace/store";
import {
  PRESENTATION_LABEL,
  chartLayoutForMode,
  visiblePresentationModes,
} from "@/core/tool-runtime/presentation";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import type {AnalysisResultView, PresentationMode} from "@/shared/types/analysis";

interface Props {
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
}

/** 图形：display attributes for the selected chart — not algorithm calculation. */
export function ChartPane({tool, result}: Props) {
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const presentationOverride = useWorkspaceStore(state => state.presentationOverride);
  const setPresentationOverride = useWorkspaceStore(state => state.setPresentationOverride);
  const requestFitView = useWorkspaceStore(state => state.requestFitView);
  const spectralColumn = useWorkspaceStore(state => state.spectralColumn);
  const setSpectralColumn = useWorkspaceStore(state => state.setSpectralColumn);
  const showSpectrum = chartPaneShowsSpectrum({
    chartType: tool?.presentation.chartType,
    analysisType: result?.analysisType,
  });

  const modeOptions = visiblePresentationModes([...new Set([
    ...(tool?.presentation.allowedOverrides || []),
    ...(presentationOverride ? [presentationOverride] : []),
    tool?.presentation.defaultLayout || "overlay",
  ].filter(Boolean) as PresentationMode[])]);

  const activeMode = (presentationOverride
    || tool?.presentation.defaultLayout
    || "overlay") as PresentationMode;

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
        <button type="button" onClick={() => requestFitView()}>
          适应窗口
        </button>
      </section>
      {modeOptions.length ? (
        <section>
          <h3>展示模式</h3>
          <div className="chart-layout-tools" role="group" aria-label="展示模式">
            {modeOptions.map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={activeMode === option}
                title={PRESENTATION_LABEL[option]}
                onClick={() => {
                  setPresentationOverride(option);
                  setChartLayout(chartLayoutForMode(option));
                }}
              >
                {PRESENTATION_LABEL[option]}
              </button>
            ))}
          </div>
        </section>
      ) : null}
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
