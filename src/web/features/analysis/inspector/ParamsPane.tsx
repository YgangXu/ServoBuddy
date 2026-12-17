import {useQuery} from "@tanstack/react-query";
import {useEffect, useMemo, useState} from "react";
import {ParameterForm, schemaHasAdvanced} from "@/core/tool-runtime/ParameterForm";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import {validateClient} from "@/core/tool-runtime/schema";
import {inspectDataset, type DatasetInspection, type DatasetSummary} from "@/services/api/datasets";
import {rolesForTool} from "@/core/workspace/analysisGroups";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tool?: ToolDefinition;
  datasets?: DatasetSummary[];
  inspection?: DatasetInspection | null;
  channelNames: string[];
  channelIds?: string[];
}

function toolHint(tool: ToolDefinition): string {
  if (tool.execution?.mode === "client" || tool.input.resource === "none") {
    return "工程计算工具：填写参数后直接运行，无需选择通道。";
  }
  const binary = Boolean(
    tool.operation && ["add", "subtract", "multiply", "divide"].includes(tool.operation),
  );
  const paired = ["response", "scatter"].includes(tool.backendTool || tool.execution?.handler || "");
  if (binary || paired || tool.input.resource === "two_uniform_time_signals") {
    return "左侧单击主通道，Ctrl/⌘ 单击第二个通道。勾选只控制图上显隐，不决定分析对象。";
  }
  if (tool.presentation.createDerivedSignal) {
    return "左侧单击要处理的通道（名称），再点可取消；然后「生成派生」。勾选只控制图上显隐。";
  }
  return "左侧单击通道名称选为分析对象，再点取消。多选时每个通道单独出一组结果。勾选只控制图上显隐。";
}

const ROLE_LABEL: Record<string, string> = {
  input: "输入",
  output: "输出",
  x: "X",
  y: "Y",
  primary: "处理通道",
  secondary: "第二通道",
  observe: "观察",
};

/** 参数：schema-driven config for the active tool only — never stack every tool. */
export function ParamsPane({
  tool,
  datasets = [],
  inspection,
  channelNames,
  channelIds = [],
}: Props) {
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const qualityPolicyMode = useWorkspaceStore(state => state.qualityPolicyMode);
  const setQualityPolicyMode = useWorkspaceStore(state => state.setQualityPolicyMode);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    setShowAdvanced(false);
  }, [tool?.id]);

  const schemaKeys = useMemo(
    () => new Set(tool?.parametersSchema.fields.map(field => field.key) || []),
    [tool],
  );
  const compareId = schemaKeys.has("compare_dataset_id")
    ? String(draft.compare_dataset_id || "")
    : "";
  const peer = useQuery({
    queryKey: ["peer-inspection", compareId],
    queryFn: () => inspectDataset(compareId),
    enabled: Boolean(
      compareId
      && compareId !== inspection?.dataset_id
      && datasets.some(item => item.dataset_id === compareId),
    ),
  });
  const peerInspection = compareId && compareId !== inspection?.dataset_id
    ? peer.data
    : inspection;

  const clientErrors = useMemo(
    () => (tool
      ? validateClient(tool.parametersSchema, draft, {
        rateHz: inspection?.rate_hz,
        maxNfft: 1048576,
      })
      : []),
    [draft, inspection?.rate_hz, tool],
  );
  const hasAdvanced = tool ? schemaHasAdvanced(tool.parametersSchema) : false;

  const compareChoices = useMemo(() => {
    if (!schemaKeys.has("compare_dataset_id") && !schemaKeys.has("compare_channel_id")) {
      return undefined;
    }
    return {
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
    };
  }, [datasets, inspection, peerInspection, schemaKeys]);

  if (!tool) {
    return <p className="muted">请先在上方选择分析工具，这里会显示该工具的参数。</p>;
  }

  const roles = rolesForTool(
    tool.backendTool,
    channelIds.map((channelId, index) => ({
      channelId,
      channelName: channelNames[index],
    })),
    {operation: tool.operation, resource: tool.input.resource, inputOrder: String(draft.inputOrder || "xy")},
  );
  const targetName = roles[0]?.channelName || roles[0]?.channelId;
  const batch = roles.length > 1 && roles.every(role => role.role === "primary");
  const targetSummary = tool.execution?.mode === "client"
    ? "本工具在本地计算，结果进入关键指标。"
    : batch
      ? `将对 ${roles.length} 个通道分别做${tool.name}，每路一组结果。`
    : tool.presentation.createDerivedSignal && targetName
    ? `将对「${targetName}」做${tool.name}，生成派生信号。`
    : !tool.presentation.createDerivedSignal && targetName && roles.length === 1
      ? `当前分析对象：${targetName}`
      : null;
  const extraSelected = channelIds.length > roles.length
    ? `另有 ${channelIds.length - roles.length} 个通道仅选中未参与本工具。`
    : null;

  return (
    <>
      <p className="muted">{toolHint(tool)}</p>
      <section>
        <h3>当前分析输入</h3>
        {roles.length ? (
          <>
            {targetSummary ? <p className="analysis-target" aria-live="polite">{targetSummary}</p> : null}
            <dl className="inspector-facts" aria-label="分析输入角色">
              {roles.map(role => (
                <div key={`${role.role}-${role.channelId}`}>
                  <dt>{ROLE_LABEL[role.role] || role.role}</dt>
                  <dd>{role.channelName || role.channelId}</dd>
                </div>
              ))}
            </dl>
            {extraSelected ? <p className="muted">{extraSelected}</p> : null}
          </>
        ) : (
          <p className="muted">尚未选择通道 — 请在左侧点击通道名称（勾选只控制显隐，不决定分析对象）。</p>
        )}
      </section>
      <section>
        <h3>算法参数</h3>
        <ParameterForm
          choices={compareChoices}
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
    </>
  );
}
