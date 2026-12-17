import {useQuery} from "@tanstack/react-query";
import {inspectDataset, type DatasetSummary} from "@/services/api/datasets";
import {useMemo, useState} from "react";
import {ParameterForm, schemaHasAdvanced} from "@/core/tool-runtime/ParameterForm";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import {validateClient} from "@/core/tool-runtime/schema";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {DatasetInspection} from "@/services/api/datasets";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  datasets?: DatasetSummary[];
  boardSettings?: React.ReactNode;
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  datasetLabel?: string;
}

/**
 * Right inspector focuses on the active tool's algorithm parameters.
 * Dataset / channel / range live in the resource tree and bottom dock — not duplicated here.
 */
export function ContextInspector({
  boardSettings,
  datasets = [],
  tool,
  result,
  inspection,
}: Props) {
  const context = useWorkspaceStore(state => state.inspectorContext);
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const qualityPolicyMode = useWorkspaceStore(state => state.qualityPolicyMode);
  const setQualityPolicyMode = useWorkspaceStore(state => state.setQualityPolicyMode);
  const spectralColumn = useWorkspaceStore(state => state.spectralColumn);
  const setSpectralColumn = useWorkspaceStore(state => state.setSpectralColumn);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const inspectorCollapsed = useWorkspaceStore(state => state.inspectorCollapsed);
  const setInspectorCollapsed = useWorkspaceStore(state => state.setInspectorCollapsed);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const compareId = String(draft.compare_dataset_id || "");
  const peer = useQuery({
    queryKey: ["peer-inspection", compareId],
    queryFn: () => inspectDataset(compareId),
    enabled: !!compareId && compareId !== inspection?.dataset_id && datasets.some(d => d.dataset_id === compareId),
  });
  const peerInspection = compareId && compareId !== inspection?.dataset_id ? peer.data : inspection;
  const clientErrors = useMemo(
    () => (tool ? validateClient(tool.parametersSchema, draft) : []),
    [draft, tool],
  );
  const hasAdvanced = tool ? schemaHasAdvanced(tool.parametersSchema) : false;
  const needsPairedChannels = tool ? ["response", "scatter"].includes(tool.backendTool) : false;
  const needsComparison = tool
    ? tool.input.resource === "two_uniform_time_signals" || Boolean(tool.operation && ["add", "subtract", "multiply", "divide"].includes(tool.operation))
    : false;
  const primaryChannel = selectedChannelIds[0]
    || inspection?.channels[0]?.channel_id
    || "";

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
          参数
        </button>
      </aside>
    );
  }

  if (boardSettings) {
    return (
      <aside className="context-inspector" aria-label="上下文检查器">
        <header className="panel-head">
          <h2>综合分析</h2>
          <button type="button" aria-label="折叠属性区" onClick={() => setInspectorCollapsed(true)}>⟩</button>
        </header>
        {boardSettings}
      </aside>
    );
  }

  return (
    <aside className="context-inspector" aria-label="上下文检查器">
      <header className="panel-head">
        <div>
          {context !== "tool" ? (
            <button type="button" className="linkish" onClick={() => setInspectorContext("tool")}>
              返回算法参数
            </button>
          ) : null}
          <h2>
            {context === "tool" ? (tool?.name || "算法参数")
              : context === "chart" ? "图形属性"
                : context === "data" ? "数据集"
                  : context === "derived" ? "派生信号"
                    : "分析记录"}
          </h2>
          {tool && context === "tool" ? (
            <p className="muted">按工具切换参数；左侧选通道，底部调样本范围。</p>
          ) : null}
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
          {(needsPairedChannels || needsComparison) ? (
            <section>
              <h3>信号配对</h3>
              {needsPairedChannels ? (
                <>
                  <label className="field">
                    <span>输入通道</span>
                    <select
                      aria-label="输入通道"
                      value={primaryChannel}
                      onChange={event => setSelectedChannelIds([
                        event.target.value,
                        ...selectedChannelIds.filter(id => id !== event.target.value),
                      ])}
                    >
                      {inspection?.channels.map(channel => (
                        <option key={channel.channel_id} value={channel.channel_id}>
                          {channel.name || channel.channel_id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>输出通道</span>
                    <select
                      aria-label="输出通道"
                      value={draft.output_channel === primaryChannel ? "" : String(draft.output_channel || "")}
                      onChange={event => setParameterDraft({...draft, output_channel: event.target.value})}
                    >
                      <option value="">请选择不同的输出通道</option>
                      {inspection?.channels.filter(channel => channel.channel_id !== primaryChannel).map(channel => (
                        <option key={channel.channel_id} value={channel.channel_id}>
                          {channel.name || channel.channel_id}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : null}
              {needsComparison && !needsPairedChannels ? (
                <p className="muted">对比通道在下方算法参数中选择。</p>
              ) : null}
            </section>
          ) : null}

          <section>
            <h3>算法参数</h3>
            <ParameterForm
              choices={{
                compare_dataset_id: [
                  {value: "", label: "当前数据集"},
                  ...datasets
                    .filter(item => item.dataset_id !== inspection?.dataset_id)
                    .map(item => ({
                      value: item.dataset_id,
                      label: item.label || item.original_filename || item.dataset_id.slice(0, 8),
                    })),
                ],
                compare_channel_id: [
                  {value: "", label: "自动选择"},
                  ...(peerInspection?.channels || []).map(channel => ({
                    value: channel.channel_id,
                    label: channel.name || channel.channel_id,
                  })),
                ],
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
              <p className="muted">参数可用</p>
            )}
          </section>

          {tool.category === "spectral" && tool.presentation.chartType === "spectrum" ? (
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
            <h3>质量策略</h3>
            <label className="field">
              <span>样本质量</span>
              <select
                aria-label="质量策略"
                value={qualityPolicyMode}
                onChange={event => setQualityPolicyMode(event.target.value as keyof typeof QUALITY_POLICIES)}
              >
                <option value="valid">仅 VALID</option>
                <option value="valid_saturated">VALID + SAT</option>
              </select>
            </label>
          </section>
        </div>
      ) : null}

      {context === "result" && result ? (
        <div className="inspector-stack">
          <p><strong>{result.analysisType}</strong></p>
          {result.analysisType === "fft" ? (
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
          {result.warnings?.length ? (
            <ul>{result.warnings.map(item => <li key={item}>{item}</li>)}</ul>
          ) : (
            <p className="muted">详细指标见底部「关键指标 / 分析结果」。</p>
          )}
        </div>
      ) : null}

      {context === "data" || context === "derived" ? (
        <div className="inspector-stack">
          <p className="muted">
            数据集与样本范围请在左侧资源树、底部「数据信息」中查看。
            这里只保留当前工具的算法参数。
          </p>
          <button type="button" className="linkish" onClick={() => setInspectorContext("tool")}>
            打开算法参数
          </button>
        </div>
      ) : null}

      {context === "chart" ? (
        <div className="inspector-stack">
          <p className="muted">布局与适应窗口在画布工具条；算法参数点上方工具后在此修改。</p>
          <button type="button" className="linkish" onClick={() => setInspectorContext("tool")}>
            打开算法参数
          </button>
        </div>
      ) : null}
    </aside>
  );
}
