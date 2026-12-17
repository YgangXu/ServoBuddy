import {BoardSettings, previewPanel, useAnalysisBoard} from "./SampleDesk";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {ToolLibrary} from "./ToolLibrary";
import {ResourceTree} from "./ResourceTree";
import {ChartWorkspace, type ChartViewActions, type PanelSpec} from "./ChartWorkspace";
import {ResultInspector} from "./ResultInspector";
import {ContextInspector} from "./ContextInspector";
import {ImportWizard} from "@/features/data-import/ImportWizard";
import {TaskCenter} from "@/features/tasks/TaskCenter";
import {ensureCatalogLoaded, getTool} from "@/core/tool-runtime/registry";
import {defaultValues} from "@/core/tool-runtime/schema";
import {useCanvasController} from "./hooks/useCanvasController";
import {nextChannelSelection} from "./hooks/useChannelSelection";
import {
  COLLAPSED_RAIL,
  resolvePresentation,
} from "@/core/tool-runtime/presentation";
import {panelsForActiveGroup} from "@/core/workspace/analysisGroups";
import {applyFocusHighlight} from "@/core/workspace/channelLink";
import {LIVE_CHART_TAB_ID} from "@/core/workspace/chartTabs";
import {ChromeMoreMenu} from "./ChromeMoreMenu";
import {LayoutSplitters} from "./LayoutSplitters";
import {
  QUALITY_POLICIES,
  resolveChannelSelection,
  toolSampleLimit,
  useWorkspaceStore,
} from "@/core/workspace/store";
import {getAuthToken} from "@/services/api/client";
import {
  discardAnalysisRun,
  discardDataset,
  fetchProjects,
  inspectDataset,
  listAnalysisRuns,
  listDatasets,
  type DatasetInspection,
} from "@/services/api/datasets";
import {derivedDatasetLabel, originalDatasetLabel} from "./resourceLabels";
import {
  COLORS,
  buildFrame,
  fetchEnvelope,
  type DisplayFrame,
  type WaveformSeries,
} from "@/services/api/samples";
import type {ResourceNode} from "@/shared/types/analysis";

ensureCatalogLoaded();

const resultNames:Record<string,string> = {
  statistics:"基础统计",fft:"FFT 频谱",stft:"时频分析",response:"频率响应",
  scatter:"散点图",transform:"信号处理",compare:"数据对比",correlation:"相关分析",
  transient:"阶跃响应",workflow:"工作流",
};

import {toResultView} from "./resultModel";
import {useDatasetController} from "./hooks/useDatasetController";
import {useResultController} from "./hooks/useResultController";
import {isClientTool, useAnalysisExecution} from "./hooks/useAnalysisExecution";
import {ProcessChain} from "./ProcessChain";

function outputDomainForTool(tool: ReturnType<typeof getTool>): "time" | "frequency" | "time_frequency" | "scalar" {
  if (!tool) return "time";
  if (tool.presentation.createDerivedSignal) return "time";
  if (tool.presentation.defaultLayout === "metrics") return "scalar";
  if (tool.presentation.chartType === "spectrogram") return "time_frequency";
  if (tool.category === "spectral") return "frequency";
  return "time";
}

export function AnalysisWorkbench() {
  const queryClient = useQueryClient();
  const toolId = useWorkspaceStore(state => state.toolId);
  const draft = useWorkspaceStore(state => state.parameterDraft);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const hydrateParameterDraft = useWorkspaceStore(state => state.hydrateParameterDraft);
  const presentationOverride = useWorkspaceStore(state => state.presentationOverride);
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const visibleChannelIds = useWorkspaceStore(state => state.visibleChannelIds);
  const setVisibleChannelIds = useWorkspaceStore(state => state.setVisibleChannelIds);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const qualityPolicyMode = useWorkspaceStore(state => state.qualityPolicyMode);
  const spectralColumn = useWorkspaceStore(state => state.spectralColumn);
  const navWidth = useWorkspaceStore(state => state.navWidth);
  const inspectorWidth = useWorkspaceStore(state => state.inspectorWidth);
  const dockHeight = useWorkspaceStore(state => state.dockHeight);
  const navCollapsed = useWorkspaceStore(state => state.navCollapsed);
  const inspectorCollapsed = useWorkspaceStore(state => state.inspectorCollapsed);
  const dockCollapsed = useWorkspaceStore(state => state.dockCollapsed);
  const setNavCollapsed = useWorkspaceStore(state => state.setNavCollapsed);
  const leftTab = useWorkspaceStore(state => state.leftTab);
  const setLeftTab = useWorkspaceStore(state => state.setLeftTab);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const setSelectedDatasetId = useWorkspaceStore(state => state.setSelectedDatasetId);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const openOrFocusChartTab = useWorkspaceStore(state => state.openOrFocusChartTab);
  const openOrFocusDatasetTab = useWorkspaceStore(state => state.openOrFocusDatasetTab);
  const chartTabs = useWorkspaceStore(state => state.chartTabs);
  const activeChartTabId = useWorkspaceStore(state => state.activeChartTabId);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setBottomTab = useWorkspaceStore(state => state.setBottomTab);
  const setMessage = useWorkspaceStore(state => state.setMessage);
  const undo = useWorkspaceStore(state => state.undo);
  const redo = useWorkspaceStore(state => state.redo);
  const canUndo = useWorkspaceStore(state => state.history.past.length > 0);
  const canRedo = useWorkspaceStore(state => state.history.future.length > 0);

  const tool = getTool(toolId);
  const [inspection, setInspection] = useState<DatasetInspection | null>(null);
  const [parentPreview, setParentPreview] = useState<{
    frame: DisplayFrame;
    series: WaveformSeries[];
    title: string;
  } | null>(null);
  const [timeSeries, setTimeSeries] = useState<WaveformSeries[]>([]);
  const [timeFrame, setTimeFrame] = useState<DisplayFrame | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  /** Keep channel lists visible for every inspected dataset to avoid tree jump. */
  const [channelIndex, setChannelIndex] = useState<Record<string, DatasetInspection["channels"]>>({});
  const viewActionsRef = useRef<ChartViewActions | null>(null);

  useEffect(() => {
    // Seed defaults once when the catalog tool is known and the draft is still empty.
    // Do not reset on every tool identity tick — that races with ParameterForm edits.
    // Tools with no parameter defaults (e.g. scatter) must not hydrate {} — that
    // retriggers this effect forever (React #185 / blank workbench).
    if (!tool) return;
    if (Object.keys(draft).length) return;
    const defaults = defaultValues(tool.parametersSchema);
    if (!Object.keys(defaults).length) return;
    hydrateParameterDraft(defaults);
  }, [tool, draft, hydrateParameterDraft]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      const key = event.key.toLowerCase();
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (key === "z" && !event.shiftKey) {
        if (undo()) event.preventDefault();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        if (redo()) event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: fetchProjects,
  });
  const projectId = projectsQuery.data?.[0]?.id;

  const board = useAnalysisBoard(inspection,projectId);
  const setActiveTab = useWorkspaceStore(state=>state.setActiveChartTab);
  const setInspector = useWorkspaceStore(state=>state.setInspectorContext);
  const activeTabKind = chartTabs.find(tab => tab.id === activeChartTabId)?.kind || "live";
  /** Observe canvas (dataset / empty live) vs analysis-result canvas. */
  const live = activeTabKind !== "result";
  const setDockCollapsed=useWorkspaceStore(state=>state.setDockCollapsed);
  const {
    boardVisible,
    composite,
    exitComposite,
    demoteToBoard,
    enterComposite,
  } = useCanvasController({
    live,
    hasInspection: Boolean(inspection),
    hasParentPreview: Boolean(parentPreview),
  });
  const importing = useRef(false);
  const openSequence = useRef(0);
  const datasetsQuery = useQuery({
    queryKey: ["datasets", projectId],
    queryFn: () => listDatasets(projectId!),
    enabled: Boolean(projectId),
  });

  const runsQuery = useQuery({
    queryKey: ["analysis-runs", projectId],
    queryFn: () => listAnalysisRuns(projectId!),
    enabled: Boolean(projectId),
  });

  const applyFullRange = useCallback((next: DatasetInspection, currentToolId = toolId) => {
    const available = Math.max(1, next.end - next.first);
    setAnalysisRange({
      first: next.first,
      count: Math.min(toolSampleLimit(currentToolId), available),
    });
  }, [setAnalysisRange, toolId]);

  const results = useResultController({
    runs: runsQuery.data,
    selectedResultId,
    live,
    activeChartTabId,
    spectralColumn,
    tool,
    setMessage,
  });
  const {
    activeResult,
    setActiveResult,
    rawArtifact,
    setRawArtifact,
    setArtifactByResult,
    resultPanels,
    setResultPanels,
    presentArtifact,
  } = results;
  const {openDataset} = useDatasetController({
    inspection,
    selectedDatasetId,
    toolId,
    openSequence,
    setInspection,
    setChannelIndex,
    setParentPreview,
    setMessage,
    exitComposite,
    clearResult: results.clearResult,
    applyFullRange,
    boardStart: board.start,
  });
  const execution = useAnalysisExecution({
    tool,
    inspection,
    projectId,
    openSequence,
    datasetsRefetch: () => datasetsQuery.refetch(),
    openDataset,
    presentArtifact,
    setActiveResult,
    setRawArtifact,
    setArtifactByResult,
    activeResult,
  });
  const {canRunAnalysis, runMutation, rerunMutation, runProcessChain, chainPending, chainCutoffHz} = execution;
  const boardRaw = boardVisible && !board.dirty[board.selected] ? board.cell?.raw : undefined;
  const selectedRaw = boardVisible ? boardRaw : rawArtifact;
  const displayed = boardVisible ? (boardRaw ? toResultView(boardRaw) : null) : activeResult;
  const source=(selectedRaw?.sources as {dataset_id:string;channel_name:string;first:number;count:number}[]|undefined)?.[0];
  const savedInspection=useQuery({
    queryKey:["peer-inspection",source?.dataset_id],
    queryFn:()=>inspectDataset(source!.dataset_id),
    enabled:!!source && source.dataset_id!==inspection?.dataset_id,
  });
  const resultDataset=source && source.dataset_id!==inspection?.dataset_id ? savedInspection.data : inspection;

  const activateChannel = useCallback(async (datasetId: string, channelId: string, multi: boolean) => {
    let next = inspection;
    // Channel pick = selection/activation only; do not force-close result chart tabs.
    if (inspection?.dataset_id !== datasetId) {
      next = await openDataset(datasetId, {preserveChannels: true}) || null;
    }
    if (!next || next.dataset_id !== datasetId) return;
    const known = new Set(next.channels.map(channel => channel.channel_id));
    if (!known.has(channelId)) return;
    const current = useWorkspaceStore.getState().selectedChannelIds.filter(id => known.has(id));
    const selected = nextChannelSelection({current, channelId, multi});
    setSelectedChannelIds(selected);
    setInspector(resolveChannelSelection({
      isDerived: (next.source as {type?: string} | undefined)?.type === "derived",
      toolId: useWorkspaceStore.getState().toolId,
    }));
  }, [inspection, openDataset, setInspector, setSelectedChannelIds]);

  useEffect(() => {
    const items = datasetsQuery.data || [];
    // Do not auto-open while a result canvas is focused — that would steal display
    // and clear the just-presented analysis overlays.
    if (activeTabKind === "result") return;
    if (!importing.current && !selectedDatasetId && !importOpen && items.length) {
      const preferred = items.find(item => item.status === "complete") || items[0];
      if (preferred) void openDataset(preferred.dataset_id);
    }
  }, [activeTabKind, datasetsQuery.data, openDataset, selectedDatasetId, importOpen]);

  // When a dataset canvas is focused, load its inspection without wiping sibling Views.
  useEffect(() => {
    const tab = chartTabs.find(item => item.id === activeChartTabId);
    if (tab?.kind !== "dataset" || !tab.datasetId) return;
    if (inspection?.dataset_id === tab.datasetId) return;
    void openDataset(tab.datasetId, {preserveChannels: true});
  }, [activeChartTabId, chartTabs, inspection?.dataset_id, openDataset]);

  // Observe chart draws visibleChannelIds; analysis uses selectedChannelIds.
  // Keep the previous series on screen while refetching so channel toggles do not blank the page.
  useEffect(() => {
    // Tab switch restores View before inspection binds — keep current plot until then.
    if (!inspection || inspection.dataset_id !== selectedDatasetId) {
      return;
    }
    if (!visibleChannelIds.length) {
      setTimeSeries([]);
      setTimeFrame(null);
      return;
    }
    let cancelled = false;
    const token = getAuthToken();
    const start = Math.max(inspection.first,Math.min(analysisRange.first,inspection.end-65536));
    const count = Math.min(65536, inspection.end - start);
    const known = new Set(inspection.channels.map(channel => channel.channel_id));
    const plotIds = visibleChannelIds.filter(id => known.has(id));
    if (!plotIds.length) {
      setTimeSeries([]);
      setTimeFrame(null);
      return;
    }
    // Drop unchecked traces immediately; keep remaining until refetch completes.
    setTimeSeries(current => {
      const kept = current.filter(item => item.channelId && plotIds.includes(item.channelId));
      return kept.length === current.length ? current : kept;
    });
    void (async () => {
      try {
        const series: WaveformSeries[] = [];
        for (const [index, channelId] of plotIds.entries()) {
          const channel = inspection.channels.find(item => item.channel_id === channelId);
          const points = await fetchEnvelope(
            inspection.dataset_id,
            channelId,
            start,
            count,
            token,
            1024,
            QUALITY_POLICIES[qualityPolicyMode].include_codes,
          );
          if (cancelled) return;
          series.push({
            channelId,
            color: COLORS[(parentPreview ? index + 1 : index) % COLORS.length],
            name: (channel?.name || channelId) + (channel?.unit && channel.unit!=="1" ? " ("+channel.unit+")" : ""),
            points,
          });
        }
        if (cancelled) return;
        const focusId = useWorkspaceStore.getState().selectedChannelIds[0];
        setTimeSeries(applyFocusHighlight(series, focusId));
        setTimeFrame(buildFrame(inspection.time_base, start, count, series[0]?.points.length || 0));
      } catch (error) {
        if (!cancelled) {
          setMessage(error instanceof Error ? error.message : String(error));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    inspection,
    parentPreview,
    selectedDatasetId,
    visibleChannelIds,
    setMessage,
    analysisRange.first,
    qualityPolicyMode,
  ]);

  // Analysis-focus highlight only — do not refetch envelopes.
  useEffect(() => {
    setTimeSeries(current => (
      current.length ? applyFocusHighlight(current, selectedChannelIds[0]) : current
    ));
  }, [selectedChannelIds]);

  const resourceTree = useMemo<ResourceNode[]>(() => {
    const items = datasetsQuery.data || [];
    const originals = items.filter(item => item.source_type !== "derived");
    const derived = items.filter(item => item.source_type === "derived");
    const runs = (runsQuery.data || []).filter(run => run.status === "succeeded" && run.artifact_id && run.analysis_run_id && (!run.task_type || run.task_type.startsWith("analysis.")));

    const formatLocalTime = (iso?: string) => {
      if (!iso) return "";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      const pad = (value: number) => String(value).padStart(2, "0");
      return [
        date.getFullYear(),
        pad(date.getMonth() + 1),
        pad(date.getDate()),
      ].join("-")
        + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    };

    const sequence = (list:typeof items) => new Map([...list].sort((a,b)=>
      (a.created_at || a.finalized_at || a.label || "").localeCompare(b.created_at || b.finalized_at || b.label || "")
      || a.dataset_id.localeCompare(b.dataset_id)).map((item,index)=>[item.dataset_id,index+1]));
    const rawNumbers=sequence(originals);
    const derivedNumbers=sequence(derived);
    const toNode = (item: typeof items[number], kind: "dataset" | "derived_signal"): ResourceNode => {
      const sequence = kind === "dataset"
        ? (rawNumbers.get(item.dataset_id) || 1)
        : (derivedNumbers.get(item.dataset_id) || 1);
      const label = kind === "dataset"
        ? originalDatasetLabel(item, sequence)
        : derivedDatasetLabel(item, sequence);
      const time = formatLocalTime(item.created_at || item.finalized_at);
      return {
        id: item.dataset_id,
        kind,
        label,
        payload: {
          datasetId: item.dataset_id,
          titleHint: time ? `${label}\n${time}` : label,
        },
        children: (channelIndex[item.dataset_id] || (
          inspection && inspection.dataset_id === item.dataset_id ? inspection.channels : undefined
        ))?.map(channel => ({
          id: channel.channel_id,
          kind: "view" as const,
          label: channel.name || channel.channel_id,
          meta: channel.unit || undefined,
        })),
      };
    };

    return [
      {
        id: "raw",
        kind: "dataset",
        label: "原始数据",
        children: originals.map(item => toNode(item, "dataset")),
      },
      {
        id: "derived",
        kind: "derived_signal",
        label: "派生信号",
        children: derived.map(item => toNode(item, "derived_signal")),
      },
      {
        id: "results",
        kind: "analysis_result",
        label: "分析结果",
        children: runs.map((run,index) => ({
          id: run.analysis_run_id,
          kind: "analysis_result" as const,
          label: (resultNames[run.tool] || run.tool)+" · "+(runs.length-index),
          meta: formatLocalTime(run.created_at) || run.status,
          payload: {
            titleHint: [
              (resultNames[run.tool] || run.tool)+" · "+(runs.length-index),
              formatLocalTime(run.created_at),
            ].filter(Boolean).join("\n"),
          },
        })),
      },
    ];
  }, [channelIndex, datasetsQuery.data, inspection, runsQuery.data]);

  const datasetName=resourceTree.flatMap(group=>group.children || []).find(node=>node.id===inspection?.dataset_id)?.label;
  const presentation = tool
    ? resolvePresentation(
      tool.presentation,
      presentationOverride,
      "time",
      outputDomainForTool(tool),
    )
    : "metrics";

  useEffect(() => {
    if (boardVisible) setChartLayout("grid");
    // Do not auto-flip single↔stack when datasets/channels change — that jumps the canvas.
  }, [boardVisible, setChartLayout]);

  const panels = useMemo(() => {
    // Layer 1 — 数据观察: multi-channel overlay only (never dump analysis charts here).
    const observePanels: PanelSpec[] = [];
    if (parentPreview) {
      observePanels.push({
        id: "parent",
        kind: "waveform",
        title: parentPreview.title,
        frame: parentPreview.frame,
        series: parentPreview.series,
      });
    }
    if (timeFrame && timeSeries.length) {
      observePanels.push({
        id: "time",
        kind: "waveform",
        title: parentPreview
          ? "派生 · 当前数据集"
          : `时域 · ${timeSeries.map(item => item.name).join(" + ")}`,
        frame: timeFrame,
        series: timeSeries,
      });
    }

    // Layer 3 — process previews belong to the result group (transform/compare), not live.
    const processPanels: PanelSpec[] = [];
    if (!live && rawArtifact) {
      const preview = previewPanel(rawArtifact);
      if (preview) processPanels.push(preview);
      const second = previewPanel(rawArtifact, 1);
      if (
        second
        && activeResult?.analysisType !== "response"
        && activeResult?.analysisType !== "scatter"
      ) {
        processPanels.push(second);
      }
    }

    if (
      !live
      && activeResult?.analysisType === "compare"
      && processPanels.length === 2
      && presentation === "overlay"
      && processPanels[0].kind === "waveform"
      && processPanels[1].kind === "waveform"
    ) {
      const [a, b] = processPanels;
      const offset = (a.frame?.first_sample_index || 0) - (b.frame?.first_sample_index || 0);
      return [{
        ...a,
        title: `对比 · ${a.title} / ${b.title}`,
        series: [
          ...a.series,
          ...b.series.map(line => ({
            ...line,
            points: line.points.map(point => ({
              ...point,
              sample_index: point.sample_index + offset,
            })),
          })),
        ],
      }];
    }

    return panelsForActiveGroup({
      kind: live ? "live" : "result",
      observePanels,
      resultPanels,
      processPanels,
      analysisType: activeResult?.analysisType,
    });
  }, [
    activeResult,
    live,
    parentPreview,
    presentation,
    resultPanels,
    rawArtifact,
    timeFrame,
    timeSeries,
  ]);

  const boardPanels = useMemo<PanelSpec[]>(()=>{
    if (!boardVisible || !timeFrame || !timeSeries.length) return board.panels;
    const pending=board.dirty[0];
    const title="时域 · "+timeSeries.map(item=>item.name).join(" + ")+(pending?"（指标待更新）":"");
    return [{id:"board-0",kind:"waveform",title,frame:timeFrame,series:timeSeries},...board.panels.slice(1)];
  },[board.panels,boardVisible,timeFrame,timeSeries]);
  const runBoard = async (indices:number[]) => {
    if (!inspection || board.busy) return;
    setMessage("综合分析运行中…");
    const failed=await board.run(inspection,indices);
    if (failed===undefined) return;
    setBottomTab("metrics");
    setMessage(failed ? "分析结束，"+failed+" 张图未生成，请查看对应图表提示" : "分析完成");
  };
  const showBoard=()=>{
    if (composite) {
      exitComposite();
      setChartLayout("single");
      return;
    }
    enterComposite();
    setDockCollapsed(false);
    setActiveTab(LIVE_CHART_TAB_ID);
    setInspector("tool");
    setChartLayout("grid");
    setBottomTab("metrics");
    if (!board.cell && inspection && !board.busy) void runBoard([0,1,2,3]);
  };
  const rangeBounds = inspection
    ? {
      first: inspection.first,
      end: inspection.end,
      total: inspection.end - inspection.first,
      limit: composite ? 32768 : toolSampleLimit(toolId),
    }
    : null;

  return (
    <main
      className={[
        "workbench-shell",
        boardVisible ? "composite" : "",
        navCollapsed ? "nav-collapsed" : "",
        inspectorCollapsed ? "insp-collapsed" : "",
        dockCollapsed ? "dock-collapsed" : "",
      ].filter(Boolean).join(" ")}
      style={{
        ["--nav" as string]: `${navCollapsed ? COLLAPSED_RAIL : navWidth}px`,
        ["--insp" as string]: `${inspectorCollapsed ? COLLAPSED_RAIL : inspectorWidth}px`,
        ["--dock" as string]: `${dockCollapsed ? COLLAPSED_RAIL : dockHeight}px`,
      }}
    >
      <header className="workbench-top">
        <div className="brand-row">
          <strong><i>∿</i> ServoBuddy</strong>
          <nav aria-label="主导航">
            <span>▧　工作台</span><a href="/">监视器</a>
            <a href="/workbench/" aria-current="page">分析</a>
            <span>学习</span><span>知识库</span><span>项目</span>
            </nav>
            <button disabled={!inspection || !!parentPreview} aria-pressed={composite} onClick={showBoard}>{composite?"返回波形":"综合分析"}</button>
        </div>
        <div className="chrome-row">
          <ToolLibrary onSelectTool={() => demoteToBoard()} />
          <div className="run-actions">
            <button type="button" onClick={() => {
              setMessage("");
              setImportOpen(true);
            }}>导入数据</button>
            <button
              type="button"
              disabled={!canUndo}
              aria-label="撤销"
              title="撤销视图变更 (Ctrl+Z)"
              onClick={() => undo()}
            >
              撤销
            </button>
            <button
              type="button"
              disabled={!canRedo}
              aria-label="重做"
              title="重做视图变更 (Ctrl+Shift+Z)"
              onClick={() => redo()}
            >
              重做
            </button>
            <TaskCenter />
            <button
              type="button"
              className="primary"
              disabled={board.busy || runMutation.isPending || (composite ? !inspection : !canRunAnalysis)}
              title={canRunAnalysis || composite
                ? undefined
                : (isClientTool(tool) ? "请先选择工具并填写参数" : "请先点击数据集中的通道，再运行分析")}
              onClick={() => composite ? void runBoard([0,1,2,3]) : runMutation.mutate()}
            >
              {!composite && isClientTool(tool)
                ? "计算"
                : !composite && tool?.presentation.createDerivedSignal
                  ? "生成派生"
                  : "运行分析"}
            </button>
            <ChromeMoreMenu>
              <button
                type="button"
                role="menuitem"
                disabled={!selectedRaw}
                onClick={() => {
                  if (!selectedRaw) return;
                  const blob = new Blob([JSON.stringify(selectedRaw, null, 2)], {type: "application/json"});
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = `servobuddy-${displayed?.analysisResultId || "result"}.json`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                导出 JSON
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!activeResult?.analysisResultId || rerunMutation.isPending}
                onClick={() => rerunMutation.mutate()}
              >
                重新运行
              </button>
            </ChromeMoreMenu>
          </div>
        </div>
        <div className="run-row">
          <span className="muted">
            {composite ? "已选：综合分析" : tool ? `已选工具：${tool.name}` : "未选择工具"}
          </span>
        </div>
      </header>

      <ImportWizard
        open={importOpen}
        projectId={projectId}
        onClose={() => setImportOpen(false)}
        onMessage={text => {
          if (text) setBottomTab("messages");
          setMessage(text);
        }}
        onImported={(datasetId, notice) => {
          importing.current=true;
          void (async () => {
            await queryClient.invalidateQueries({queryKey: ["datasets"]});
            await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
            const next=await openDataset(datasetId);
            if (!next) return;
            setBottomTab("messages");
            setMessage(notice);
          })().catch(error => {
            setBottomTab("messages");
            setMessage(String(error));
          }).finally(()=>{importing.current=false;});
        }}
      />

      <aside className={`nav-dock${navCollapsed ? " is-collapsed" : ""}`} aria-label="资源">
        {navCollapsed ? (
          <button
            type="button"
            className="panel-rail-btn"
            aria-label="展开资源区"
            title="展开资源区"
            onClick={() => setNavCollapsed(false)}
          >
            资源
          </button>
        ) : (
          <>
            <div className="panel-head">
              <div className="dock-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={leftTab === "resources"} onClick={() => setLeftTab("resources")}>资源</button>
                <button type="button" role="tab" aria-selected={leftTab === "history"} onClick={() => setLeftTab("history")}>历史</button>
              </div>
              <button
                type="button"
                className="panel-collapse-btn"
                aria-label="折叠资源区"
                title="折叠资源区"
                onClick={() => setNavCollapsed(true)}
              >
                ⟨
              </button>
            </div>
            {leftTab === "resources" ? (
              <ResourceTree
                tree={resourceTree.filter(node => node.id !== "results")}
                onOpenDataset={id => void openDataset(id)}
                onActivateChannel={(datasetId, channelId, multi) => {
                  void activateChannel(datasetId, channelId, multi);
                }}
                onDeleteDataset={(datasetId, kind) => {
                  const tip = kind === "derived_signal"
                    ? "确定彻底删除此派生信号？删除后不可从历史恢复。"
                    : "确定彻底删除此数据集？删除后不可从历史恢复。";
                  if (!window.confirm(tip)) return;
                  void discardDataset(datasetId)
                    .then(async () => {
                      if (selectedDatasetId === datasetId) {
                        setInspection(null);
                        setSelectedDatasetId(undefined);
                        setSelectedChannelIds([]);
                        setVisibleChannelIds([]);
                      }
                      await queryClient.invalidateQueries({queryKey: ["datasets"]});
                      setBottomTab("messages");
                      setMessage(kind === "derived_signal" ? "派生信号已删除" : "数据集已删除");
                    })
                    .catch(error => {
                      setBottomTab("messages");
                      setMessage(error instanceof Error ? error.message : String(error));
                    });
                }}
              />
            ) : (
              <ResourceTree
                tree={resourceTree.filter(node => node.id === "results")}
                onOpenDataset={id => void openDataset(id)}
                onDeleteResult={resultId => {
                  if (!window.confirm("确定彻底删除此分析结果？相关派生数据也会一并移除。")) return;
                  void discardAnalysisRun(resultId)
                    .then(async result => {
                      if (selectedResultId === resultId) {
                        setSelectedResultId(undefined);
                        setActiveResult(null);
                        setRawArtifact(null);
                        setResultPanels([]);
                        setActiveTab(LIVE_CHART_TAB_ID);
                      }
                      const removed = result.discarded_datasets || [];
                      if (removed.includes(selectedDatasetId || "")) {
                        setInspection(null);
                        setSelectedDatasetId(undefined);
                        setSelectedChannelIds([]);
                        setVisibleChannelIds([]);
                      }
                      await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
                      await queryClient.invalidateQueries({queryKey: ["datasets"]});
                      setBottomTab("messages");
                      setMessage("分析结果已删除");
                    })
                    .catch(error => {
                      setBottomTab("messages");
                      setMessage(error instanceof Error ? error.message : String(error));
                    });
                }}
              />
            )}
          </>
        )}
      </aside>

      <LayoutSplitters />

      <ChartWorkspace
        key={activeChartTabId}
        title={boardVisible?"综合分析":datasetName || "分析画布"}
        selectedPanel={boardVisible?"board-"+board.selected:undefined}
        onPanelSelect={boardVisible?id=>{
          if (!id.startsWith("board-")) return;
          enterComposite();
          board.select(Number(id.slice(6)));
          setBottomTab("metrics");
        }:undefined}
        subtitle={!live && source ? (resultDataset?.label || source.dataset_id.slice(0,8))+" · "+source.channel_name+" · 样本 "+source.first+"–"+(source.first+source.count-1) : inspection
          ? `${inspection.label || inspection.dataset_id.slice(0, 8)} · ${inspection.end - inspection.first} 样本 · ${inspection.rate_hz || "?"} Hz`
          : "请选择数据集"}
        mode={boardVisible?"grid":presentation}
        panels={boardVisible?boardPanels:panels}
        overview={{frame: timeFrame, series: timeSeries}}
        rangeBounds={rangeBounds}
        onSelectFullRange={inspection ? () => applyFullRange(inspection,composite?"analysis.statistics":toolId) : undefined}
        onViewActions={actions => { viewActionsRef.current = actions; }}
        focusedChannelId={selectedChannelIds[0]}
        onSeriesSelect={channelId => {
          if (!inspection) return;
          void activateChannel(inspection.dataset_id, channelId, false);
        }}
      />

      <ContextInspector
        datasets={datasetsQuery.data}
        boardSettings={composite && inspection ? <BoardSettings board={board} inspection={inspection} onRun={()=>void runBoard([board.selected])}/> : undefined}
        tool={tool}
        result={activeResult}
        inspection={inspection}
        datasetLabel={datasetName}
        processChain={inspection && tool && !isClientTool(tool) ? (
          <ProcessChain
            cutoffHz={chainCutoffHz}
            terminalLabel={tool.name}
            busy={chainPending}
            disabled={!canRunAnalysis}
            onRun={() => void runProcessChain()}
          />
        ) : undefined}
      />

      <ResultInspector
        pending={boardVisible && board.dirty[board.selected]}
        result={displayed}
        inspection={resultDataset}
        onOpenDerived={id => void openDataset(id, {focusLive: true})}
        rangeBounds={rangeBounds}
        onSelectFullRange={inspection ? () => applyFullRange(inspection, composite ? "analysis.statistics" : toolId) : undefined}
        onUseCurrentView={() => viewActionsRef.current?.useCurrentView()}
      />
    </main>
  );
}
