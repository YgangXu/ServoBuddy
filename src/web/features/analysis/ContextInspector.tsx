import {ParameterForm} from "@/core/tool-runtime/ParameterForm";
import {PRESENTATION_LABEL} from "@/core/tool-runtime/presentation";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import type {AnalysisResultView, PresentationMode} from "@/shared/types/analysis";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";
import {WorkflowPanel} from "./WorkflowPanel";

interface Props {
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
  datasetLabel?: string;
  onRunWorkflow?: (steps: unknown[]) => Promise<void>;
}

export function ContextInspector({tool, result, datasetLabel, onRunWorkflow}: Props) {
  const context = useWorkspaceStore(state => state.inspectorContext);
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const override = useWorkspaceStore(state => state.presentationOverride);
  const setPresentationOverride = useWorkspaceStore(state => state.setPresentationOverride);
  const range = useWorkspaceStore(state => state.analysisRange);
  const qualityPolicyMode = useWorkspaceStore(state => state.qualityPolicyMode);
  const setQualityPolicyMode = useWorkspaceStore(state => state.setQualityPolicyMode);
  const spectralColumn = useWorkspaceStore(state => state.spectralColumn);
  const setSpectralColumn = useWorkspaceStore(state => state.setSpectralColumn);

  return (
    <aside className="context-inspector" aria-label="上下文检查器">
      <header>
        <h2>
          {context === "tool" ? "工具参数"
            : context === "chart" ? "图形属性"
              : context === "data" ? "数据集"
                : context === "derived" ? "派生信号"
                  : "分析记录"}
        </h2>
        {tool && context === "tool" ? <p className="muted">{tool.name}</p> : null}
      </header>

      {context === "tool" && tool ? (
        <div className="inspector-stack">
          <section>
            <h3>公共输入</h3>
            <p className="muted">信号：{datasetLabel || "未选择"}</p>
            <p className="muted">范围：样本 {range.first} · 数量 {range.count}</p>
            <label className="field">
              <span>质量策略</span>
              <select
                value={qualityPolicyMode}
                onChange={event => setQualityPolicyMode(event.target.value as keyof typeof QUALITY_POLICIES)}
              >
                <option value="valid">仅 VALID</option>
                <option value="valid_saturated">VALID + SAT</option>
              </select>
            </label>
          </section>
          <section>
            <h3>算法参数</h3>
            <ParameterForm
              schema={tool.parametersSchema}
              values={draft}
              onChange={setParameterDraft}
            />
          </section>
          {tool.category === "spectral" && tool.presentation.chartType === "spectrum" ? (
            <section>
              <h3>第二频谱图</h3>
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
            <h3>输出方式</h3>
            <label className="field">
              <span>展示模式</span>
              <select
                value={override || tool.presentation.defaultLayout}
                onChange={event => {
                  const value = event.target.value as PresentationMode;
                  setPresentationOverride(
                    value === tool.presentation.defaultLayout ? undefined : value,
                  );
                }}
              >
                {tool.presentation.allowedOverrides.map(mode => (
                  <option key={mode} value={mode}>{PRESENTATION_LABEL[mode]}</option>
                ))}
              </select>
            </label>
            <p className="muted">
              默认：{PRESENTATION_LABEL[tool.presentation.defaultLayout]}
              {tool.presentation.createDerivedSignal ? " · 生成派生信号" : " · 不新建时域通道"}
            </p>
          </section>
          {onRunWorkflow && !tool.presentation.createDerivedSignal ? (
            <WorkflowPanel onRun={onRunWorkflow} />
          ) : null}
        </div>
      ) : null}

      {context === "result" && result ? (
        <div className="inspector-stack">
          <p><strong>{result.analysisType}</strong></p>
          {result.analysisType === "fft" ? (
            <section>
              <h3>第二频谱图</h3>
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
            <h3>来源追溯</h3>
            <pre>{JSON.stringify(result.provenance || {}, null, 2)}</pre>
          </section>
          <section>
            <h3>参数</h3>
            <pre>{JSON.stringify(result.parameters || {}, null, 2)}</pre>
          </section>
          {result.warnings?.length ? (
            <ul>{result.warnings.map(item => <li key={item}>{item}</li>)}</ul>
          ) : null}
        </div>
      ) : null}

      {(context === "chart" || context === "data" || context === "derived") && !result ? (
        <p className="muted">选择图形、数据或派生信号后显示对应属性。</p>
      ) : null}
    </aside>
  );
}
