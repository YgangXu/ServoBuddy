import {useQuery} from "@tanstack/react-query";
import {inspectDataset, type DatasetSummary} from "@/services/api/datasets";
import {useMemo, useState} from "react";
import {ParameterForm, schemaHasAdvanced} from "@/core/tool-runtime/ParameterForm";
import {PRESENTATION_LABEL, visiblePresentationModes} from "@/core/tool-runtime/presentation";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import {validateClient} from "@/core/tool-runtime/schema";
import type {AnalysisResultView, PresentationMode} from "@/shared/types/analysis";
import type {DatasetInspection} from "@/services/api/datasets";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";
import {WorkflowPanel} from "./WorkflowPanel";

interface Props {
  datasets?: DatasetSummary[];
  boardSettings?: React.ReactNode;
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  datasetLabel?: string;
  onRunWorkflow?: (steps: unknown[]) => Promise<void>;
}

export function ContextInspector({
  boardSettings,
  datasets = [],
  tool,
  result,
  inspection,
  datasetLabel,
  onRunWorkflow,
}: Props) {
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
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const chartLayout = useWorkspaceStore(state => state.chartLayout);
  const activeChartTabId = useWorkspaceStore(state => state.activeChartTabId);
  const chartTabs = useWorkspaceStore(state => state.chartTabs);
  const inspectorCollapsed = useWorkspaceStore(state => state.inspectorCollapsed);
  const setInspectorCollapsed = useWorkspaceStore(state => state.setInspectorCollapsed);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const compareId=String(draft.compare_dataset_id || "");
  const peer = useQuery({
    queryKey:["peer-inspection",compareId],
    queryFn:()=>inspectDataset(compareId),
    enabled:!!compareId && compareId!==inspection?.dataset_id && datasets.some(d=>d.dataset_id===compareId),
  });
  const peerInspection=compareId && compareId!==inspection?.dataset_id?peer.data:inspection;
  const clientErrors = useMemo(
    () => (tool ? validateClient(tool.parametersSchema, draft) : []),
    [draft, tool],
  );
  const hasAdvanced = tool ? schemaHasAdvanced(tool.parametersSchema) : false;
  const activeTab = chartTabs.find(tab => tab.id === activeChartTabId);
  const primaryChannel = selectedChannelIds[0]
    || inspection?.channels[0]?.channel_id
    || "—";

  if (inspectorCollapsed) {
    return (
      <aside className="context-inspector is-collapsed" aria-label="上下文检查器">
        <button
          type="button"
          className="panel-rail-btn"
          aria-label="展开属性区"
          title="展开属性区"
          onClick={() => setInspectorCollapsed(false)}
        >
          属性
        </button>
      </aside>
    );
  }

  if (boardSettings) return <aside className="context-inspector" aria-label="上下文检查器">
    <header className="panel-head"><h2>综合分析</h2><button aria-label="折叠属性区" onClick={()=>setInspectorCollapsed(true)}>⟩</button></header>
    {boardSettings}
  </aside>;

  return (
    <aside className="context-inspector" aria-label="上下文检查器">
      <header className="panel-head">
        <div>
          {context!=="tool" && <button type="button" className="linkish" onClick={()=>setInspectorContext("tool")}>分析参数</button>}
          <h2>
            {context === "tool" ? "工具参数"
              : context === "chart" ? "图形属性"
                : context === "data" ? "数据集"
                  : context === "derived" ? "派生信号"
                    : "分析记录"}
          </h2>
          {tool && context === "tool" ? <p className="muted">{tool.name}</p> : null}
        </div>
        <button
          type="button"
          className="panel-collapse-btn"
          aria-label="折叠属性区"
          title="折叠属性区"
          onClick={() => setInspectorCollapsed(true)}
        >
          ⟩
        </button>
      </header>

      {context === "tool" && tool ? (
        <div className="inspector-stack">
          <section>
            <h3>公共输入</h3>
            <p className="muted">信号：{datasetLabel || "未选择"}</p>
            <label className="field">输入通道
              <select value={primaryChannel} onChange={e => setSelectedChannelIds([e.target.value,...selectedChannelIds.filter(id=>id!==e.target.value)])}>
                {inspection?.channels.map(c=><option key={c.channel_id} value={c.channel_id}>{c.name || c.channel_id}</option>)}
              </select>
            </label>
            {["response","scatter"].includes(tool.backendTool) && <label className="field">输出通道
              <select value={draft.output_channel===primaryChannel?"":String(draft.output_channel || "")}
                onChange={e=>setParameterDraft({...draft,output_channel:e.target.value})}>
                <option value="">请选择不同的输出通道</option>
                {inspection?.channels.filter(c=>c.channel_id!==primaryChannel).map(c=>
                  <option key={c.channel_id} value={c.channel_id}>{c.name || c.channel_id}</option>)}
              </select>
            </label>}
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
              choices={{
                compare_dataset_id:[{value:"",label:"当前数据集"},...datasets.filter(d=>d.dataset_id!==inspection?.dataset_id).map(d=>({value:d.dataset_id,label:d.label || d.dataset_id}))],
                compare_channel_id:[{value:"",label:"自动选择"},...(peerInspection?.channels || []).map(c=>({value:c.channel_id,label:c.name || c.channel_id}))],
              }}
              schema={tool.parametersSchema}
              values={draft}
              onChange={setParameterDraft}
              showAdvanced={showAdvanced}
              errors={clientErrors}
            />
            {hasAdvanced ? (
              <button
                type="button"
                className="linkish"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced(value => !value)}
              >
                {showAdvanced ? "收起高级参数" : "展开高级参数"}
              </button>
            ) : null}
            {clientErrors.length ? (
              <ul className="param-errors" aria-label="参数校验">
                {clientErrors.map(error => <li key={error}>{error}</li>)}
              </ul>
            ) : (
              <p
                className="muted hint-tooltip"
                title="前端即时校验通过；后端仍会完整校验。"
              >
                参数校验通过
              </p>
            )}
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
            {visiblePresentationModes(tool.presentation.allowedOverrides).length ? (
            <label className="field">
              <span>展示模式</span>
              <select
                value={
                  visiblePresentationModes([override || tool.presentation.defaultLayout])[0]
                  || visiblePresentationModes(tool.presentation.allowedOverrides)[0]
                  || tool.presentation.defaultLayout
                }
                onChange={event => {
                  const value = event.target.value as PresentationMode;
                  setPresentationOverride(
                    value === tool.presentation.defaultLayout ? undefined : value,
                  );
                }}
              >
                {visiblePresentationModes(tool.presentation.allowedOverrides).map(mode => (
                  <option key={mode} value={mode}>{PRESENTATION_LABEL[mode]}</option>
                ))}
              </select>
            </label>
            ) : null}
            <p
              className="muted hint-tooltip"
              title={
                `默认：${PRESENTATION_LABEL[tool.presentation.defaultLayout]}`
                + (tool.presentation.createDerivedSignal ? " · 生成派生信号" : " · 不新建时域通道")
              }
            >
              {PRESENTATION_LABEL[tool.presentation.defaultLayout]}
              {tool.presentation.createDerivedSignal ? " · 派生" : ""}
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

      {context === "data" ? (
        <div className="inspector-stack">
          <section>
            <h3>选中数据集</h3>
            <p>{datasetLabel || inspection?.label || inspection?.dataset_id || "未选择"}</p>
            <p className="muted">
              样本 {inspection ? `${inspection.first} … ${inspection.end}` : "—"}
              {inspection?.rate_hz ? ` · ${inspection.rate_hz} Hz` : ""}
            </p>
          </section>
          <section>
            <h3>通道</h3>
            <p className="muted">主通道：{primaryChannel}</p>
            <p className="muted">叠加：{selectedChannelIds.join(", ") || "无"}</p>
          </section>
          <section>
            <h3>分析窗口</h3>
            <p className="muted">起始 {range.first} · 数量 {range.count}</p>
          </section>
        </div>
      ) : null}

      {context === "derived" ? (
        <div className="inspector-stack">
          <section>
            <h3>派生信号</h3>
            <p>{datasetLabel || inspection?.label || inspection?.dataset_id || "未选择"}</p>
            <p className="muted">
              来源：{String(inspection?.source?.type || inspection?.source?.operation || "derived")}
            </p>
          </section>
          <section>
            <h3>分析窗口</h3>
            <p className="muted">起始 {range.first} · 数量 {range.count}</p>
          </section>
        </div>
      ) : null}

      {context === "chart" ? (
        <div className="inspector-stack">
          <section>
            <h3>画布布局</h3>
            <p className="muted">模板：{chartLayout}</p>
            <p className="muted">
              页签：{activeTab?.label || activeChartTabId}
              {activeTab?.kind === "result" ? ` · 结果 ${activeTab.resultId}` : " · 实时波形"}
            </p>
          </section>
          <p
            className="muted hint-tooltip"
            title="点击波形面板可继续查看光标读数；布局切换见画布工具条。"
          >
            光标与布局提示
          </p>
        </div>
      ) : null}
    </aside>
  );
}
