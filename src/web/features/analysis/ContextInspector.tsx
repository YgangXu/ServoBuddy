import {ParameterForm} from "@/core/tool-runtime/ParameterForm";
import {PRESENTATION_LABEL} from "@/core/tool-runtime/presentation";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import type {AnalysisResultView, PresentationMode} from "@/shared/types/analysis";
import {useWorkspaceStore, type QualityPolicyMode} from "@/core/workspace/store";

interface Props {
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
  datasetLabel?: string;
}

function QualityPolicyField() {
  const qualityPolicy = useWorkspaceStore(state => state.qualityPolicy);
  const setQualityPolicy = useWorkspaceStore(state => state.setQualityPolicy);
  return (
    <label className="field">
      <span>质量策略</span>
      <select
        value={qualityPolicy}
        onChange={event => setQualityPolicy(event.target.value as QualityPolicyMode)}
      >
        <option value="valid">仅 VALID</option>
        <option value="valid_saturated">VALID + SATURATED</option>
      </select>
    </label>
  );
}

export function ContextInspector({tool, result, datasetLabel}: Props) {
  const context = useWorkspaceStore(state => state.inspectorContext);
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const override = useWorkspaceStore(state => state.presentationOverride);
  const setPresentationOverride = useWorkspaceStore(state => state.setPresentationOverride);
  const range = useWorkspaceStore(state => state.analysisRange);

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
            <QualityPolicyField />
          </section>
          <section>
            <h3>算法参数</h3>
            <ParameterForm
              schema={tool.parametersSchema}
              values={draft}
              onChange={setParameterDraft}
            />
          </section>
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
        </div>
      ) : null}

      {context === "result" && result ? (
        <div className="inspector-stack">
          <p><strong>{result.analysisType}</strong></p>
          <pre>{JSON.stringify(result.parameters || {}, null, 2)}</pre>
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
