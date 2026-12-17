import {useCallback, useMemo, useState, type MutableRefObject} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {executeTool} from "@/core/tool-runtime/execution";
import {formatToolError} from "@/core/tool-runtime/errors";
import {getTool, type ToolDefinition} from "@/core/tool-runtime/registry";
import {validateClient, type ValidationContext} from "@/core/tool-runtime/schema";
import {QUALITY_POLICIES, useWorkspaceStore} from "@/core/workspace/store";
import {
  createAnalysisRun,
  createAnalysisWorkflow,
  inspectDataset,
  readArtifactContent,
  rerunAnalysisRun,
  type DatasetInspection,
} from "@/services/api/datasets";
import type {AnalysisResultView} from "@/shared/types/analysis";
import {toResultView} from "../resultModel";

function needsComparison(tool: ToolDefinition | undefined, draft: Record<string, unknown>): boolean {
  if (!tool) return false;
  if (tool.capabilities?.requiresSecondChannel) return true;
  if (tool.backendTool === "compare") return true;
  if (tool.backendTool === "correlation" && draft.mode === "cross") return true;
  if (tool.operation && ["add", "subtract", "multiply", "divide"].includes(tool.operation)) return true;
  return false;
}

export function isClientTool(tool: ToolDefinition | undefined): boolean {
  if (!tool) return false;
  return tool.execution?.mode === "client"
    || tool.input.resource === "none"
    || tool.category === "engineering";
}

async function resolveComparison(
  draft: Record<string, unknown>,
  fallback: DatasetInspection,
): Promise<Record<string, unknown>> {
  const datasetId = String(draft.compare_dataset_id || fallback.dataset_id);
  const inspection = datasetId === fallback.dataset_id
    ? fallback
    : await inspectDataset(datasetId);
  const channelId = String(
    draft.compare_channel_id
    || inspection.channels[0]?.channel_id
    || "",
  );
  if (!channelId) throw new Error("请选择对比通道");
  return {
    dataset_id: inspection.dataset_id,
    manifest_hash: inspection.manifest_hash,
    channel_id: channelId,
    first: Number(draft.compare_first ?? inspection.first),
  };
}

/** Validate, dispatch (client / task / workflow worker), and record the run. */
export function useAnalysisExecution(input: {
  tool?: ToolDefinition;
  inspection: DatasetInspection | null;
  projectId?: string;
  openSequence: MutableRefObject<number>;
  datasetsRefetch: () => Promise<unknown>;
  openDataset: (datasetId: string) => Promise<DatasetInspection | undefined>;
  presentArtifact: (artifactId: string) => Promise<AnalysisResultView | null>;
  setActiveResult: (view: AnalysisResultView | null) => void;
  setRawArtifact: (raw: Record<string, unknown> | null) => void;
  setArtifactByResult: (update: (prev: Record<string, string>) => Record<string, string>) => void;
  activeResult: AnalysisResultView | null;
}) {
  const queryClient = useQueryClient();
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const qualityPolicyMode = useWorkspaceStore(state => state.qualityPolicyMode);
  const setMessage = useWorkspaceStore(state => state.setMessage);
  const setBottomTab = useWorkspaceStore(state => state.setBottomTab);

  const validationContext = useMemo<ValidationContext>(() => ({
    rateHz: input.inspection?.rate_hz,
    sampleCount: analysisRange.count,
    maxNfft: 8192,
  }), [analysisRange.count, input.inspection?.rate_hz]);

  const buildRunBody = useCallback(async () => {
    const tool = input.tool;
    if (!tool) throw new Error("未选择工具");
    if (isClientTool(tool)) {
      const prepared = await executeTool({
        tool,
        toolId: tool.id,
        values: draft,
        context: validationContext,
      });
      if (!prepared.ok) throw new Error(formatToolError(prepared.error));
      return {kind: "client" as const, prepared};
    }
    const inspection = input.inspection;
    if (!inspection) throw new Error("请先打开数据集");
    const channelId = selectedChannelIds[0];
    if (!channelId) throw new Error("请先点击选择要分析的通道");
    if (!inspection.channels.some(channel => channel.channel_id === channelId)) {
      throw new Error("请先点击选择当前数据集中的通道");
    }
    const errors = validateClient(tool.parametersSchema, draft, validationContext);
    if (errors.length) throw new Error(errors[0]);

    const draftForRequest = {...draft};
    if (needsComparison(tool, draft)) {
      if (!draftForRequest.compare_dataset_id) {
        draftForRequest.compare_dataset_id = inspection.dataset_id;
      }
      if (!draftForRequest.compare_channel_id) {
        if (draftForRequest.compare_dataset_id === inspection.dataset_id) {
          const other = selectedChannelIds.find(id => id !== channelId);
          if (!other) throw new Error("该分析需要两个通道：先选主通道，再 Ctrl/⌘ 单击叠加第二个通道");
          draftForRequest.compare_channel_id = other;
        }
      }
      if (draftForRequest.compare_first === undefined || draftForRequest.compare_first === "") {
        if (draftForRequest.compare_dataset_id === inspection.dataset_id) {
          draftForRequest.compare_first = analysisRange.first;
        }
      }
    }

    const prepared = await executeTool({
      tool,
      toolId: tool.id,
      values: draftForRequest,
      context: validationContext,
    });
    if (!prepared.ok) throw new Error(formatToolError(prepared.error));
    const body: Record<string, unknown> = {
      ...prepared.request,
      count: analysisRange.count,
      quality_policy: QUALITY_POLICIES[qualityPolicyMode],
      input: {
        dataset_id: inspection.dataset_id,
        manifest_hash: inspection.manifest_hash,
        channel_id: channelId,
        first: analysisRange.first,
      },
    };
    if (["response", "scatter"].includes(tool.backendTool || tool.execution.handler)) {
      const output = String(draft.output_channel || selectedChannelIds.find(id => id !== channelId) || "");
      if (output === channelId || !inspection.channels.some(channel => channel.channel_id === output)) {
        throw new Error("该分析需要两个通道：先选输入，再 Ctrl/⌘ 单击选择输出通道");
      }
      body.comparison = {...body.input as Record<string, unknown>, channel_id: output};
    }
    if (needsComparison(tool, draftForRequest)) {
      body.comparison = await resolveComparison(draftForRequest, inspection);
      if (!body.alignment) body.alignment = draftForRequest.alignment || "offset";
    }
    if (tool.execution.handler === "v15") {
      body.channel_ids = selectedChannelIds.filter(id => (
        inspection.channels.some(channel => channel.channel_id === id)
      ));
    }
    return {kind: "server" as const, body, prepared};
  }, [
    analysisRange,
    draft,
    input.inspection,
    input.tool,
    qualityPolicyMode,
    selectedChannelIds,
    validationContext,
  ]);

  const canRunAnalysis = Boolean(
    input.tool
    && (
      isClientTool(input.tool)
      || (
        input.inspection
        && selectedChannelIds[0]
        && input.inspection.channels.some(channel => channel.channel_id === selectedChannelIds[0])
        && (
          !needsComparison(input.tool, draft) && !["response", "scatter"].includes(input.tool.backendTool || "")
          || selectedChannelIds.length >= 2
          || Boolean(draft.compare_channel_id || draft.output_channel)
        )
      )
    ),
  );

  const runMutation = useMutation({
    mutationFn: async () => {
      const built = await buildRunBody();
      if (built.kind === "client") {
        return {kind: "client" as const, prepared: built.prepared, datasetSequence: input.openSequence.current};
      }
      if (!input.projectId) throw new Error("未找到项目");
      const task = await createAnalysisRun(input.projectId, built.body);
      return {kind: "server" as const, task, datasetSequence: input.openSequence.current};
    },
    onMutate: () => {
      setMessage(isClientTool(input.tool) ? "计算中…" : "分析运行中…");
    },
    onSuccess: async (payload) => {
      if (payload.kind === "client") {
        const result = payload.prepared.record.result || {};
        const view = toResultView({
          analysis_result_id: payload.prepared.record.runId,
          analysis_run_id: payload.prepared.record.runId,
          tool: payload.prepared.tool.id,
          algorithm_version: payload.prepared.record.algorithmVersion,
          metrics: (result.metrics || {}) as Record<string, unknown>,
          metric_entries: result.metric_entries,
          warnings: result.warnings,
          parameters: payload.prepared.request,
          created_at: payload.prepared.record.completedAt || payload.prepared.record.startedAt,
        });
        input.setActiveResult(view);
        input.setRawArtifact({
          ...result,
          analysis_result_id: view.analysisResultId,
          tool: payload.prepared.tool.id,
          metrics: result.metrics,
          metric_entries: result.metric_entries,
          warnings: result.warnings,
          request: payload.prepared.request,
        });
        setBottomTab("metrics");
        setMessage("计算完成");
        return;
      }
      const {task, datasetSequence} = payload;
      await queryClient.invalidateQueries({queryKey: ["datasets"]});
      await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
      const stillCurrent = () => datasetSequence === input.openSequence.current;
      if (!stillCurrent()) {
        setMessage("数据集已切换，本次结果未显示");
        return;
      }
      const artifactId = String(task.artifact_id || "");
      setBottomTab("metrics");
      if (input.tool?.presentation.createDerivedSignal && artifactId) {
        const raw = await readArtifactContent(artifactId);
        if (!stillCurrent()) {
          setMessage("数据集已切换，本次结果未显示");
          return;
        }
        const view = toResultView(raw);
        if (view.analysisResultId) {
          input.setArtifactByResult(prev => ({...prev, [view.analysisResultId]: artifactId}));
        }
        const derivedId = view.derivedSignalRefs?.[0];
        if (derivedId) {
          await input.datasetsRefetch();
          if (!stillCurrent()) {
            setMessage("数据集已切换，本次结果未显示");
            return;
          }
          await input.openDataset(derivedId);
          setMessage("派生数据已生成，可继续做 FFT / Bode 等分析");
          return;
        }
      }
      if (artifactId) await input.presentArtifact(artifactId);
      setMessage("分析完成");
    },
    onError: error => {
      setMessage(error instanceof Error ? error.message : String(error));
    },
  });

  const rerunMutation = useMutation({
    mutationFn: async () => {
      if (!input.activeResult?.analysisResultId) throw new Error("没有可重跑的结果");
      return rerunAnalysisRun(input.activeResult.analysisResultId);
    },
    onMutate: () => {
      setMessage("重新运行中…");
    },
    onSuccess: async task => {
      await queryClient.invalidateQueries({queryKey: ["datasets"]});
      await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
      const artifactId = String(task.artifact_id || "");
      if (artifactId) await input.presentArtifact(artifactId);
      setMessage("重新运行完成");
    },
    onError: error => setMessage(error instanceof Error ? error.message : String(error)),
  });

  const chainCutoffHz = Math.min(50, (input.inspection?.rate_hz && input.inspection.rate_hz > 0)
    ? input.inspection.rate_hz / 4
    : 50);
  const [chainPending, setChainPending] = useState(false);

  const runProcessChain = useCallback(async () => {
    setChainPending(true);
    try {
      const built = await buildRunBody();
      if (built.kind !== "server") throw new Error("处理链需要已打开的数据集和后端分析工具");
      if (!input.projectId) throw new Error("未找到项目");
      let analysisBody = built.body;
      if (analysisBody.tool === "transform" || !analysisBody.tool) {
        const stats = getTool("analysis.statistics");
        if (!stats) throw new Error("未注册基础统计");
        analysisBody = {
          ...stats.buildRequest({variance_mode: "population"}),
          count: analysisBody.count,
          quality_policy: analysisBody.quality_policy,
          input: analysisBody.input,
        };
      }
      const {input: selection, count, quality_policy, ...toolFields} = analysisBody;
      setMessage("处理链运行中…");
      const task = await createAnalysisWorkflow(input.projectId, {
        input: selection,
        count,
        quality_policy,
        steps: [
          {operation: "detrend", parameters: {mode: "linear"}},
          {
            operation: "filter",
            parameters: {
              family: "iir",
              kind: "lowpass",
              cutoff_hz: chainCutoffHz,
              order: 4,
              direction: "zero_phase",
            },
          },
        ],
        analysis: toolFields,
      });
      await queryClient.invalidateQueries({queryKey: ["datasets"]});
      await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
      const artifactId = String(task.artifact_id || "");
      if (artifactId) await input.presentArtifact(artifactId);
      setMessage("处理链完成");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setChainPending(false);
    }
  }, [buildRunBody, chainCutoffHz, input, queryClient, setMessage]);

  return {
    canRunAnalysis,
    runMutation,
    rerunMutation,
    runProcessChain,
    chainPending,
    chainCutoffHz,
    validationContext,
  };
}
