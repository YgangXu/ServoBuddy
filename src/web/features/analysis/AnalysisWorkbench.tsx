import {useCallback, useEffect, useMemo, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {ToolLibrary} from "./ToolLibrary";
import {ResourceTree} from "./ResourceTree";
import {ChartWorkspace, type PanelSpec} from "./ChartWorkspace";
import {ResultInspector} from "./ResultInspector";
import {ContextInspector} from "./ContextInspector";
import {ImportWizard} from "@/features/data-import/ImportWizard";
import {ensureCatalogLoaded, getTool} from "@/core/tool-runtime/registry";
import {defaultValues, validateClient} from "@/core/tool-runtime/schema";
import {resolvePresentation} from "@/core/tool-runtime/presentation";
import {useWorkspaceStore} from "@/core/workspace/store";
import type {StftMetrics} from "@/core/visualization/SpectrogramHost";
import {getAuthToken} from "@/services/api/client";
import {
  createAnalysisRun,
  fetchProjects,
  inspectDataset,
  listAnalysisRuns,
  listDatasets,
  readArtifactContent,
  type DatasetInspection,
} from "@/services/api/datasets";
import {
  COLORS,
  buildFrame,
  fetchAllSeriesBins,
  fetchEnvelope,
  isStftFrames,
  type DisplayFrame,
  type SeriesBin,
  type WaveformSeries,
} from "@/services/api/samples";
import type {AnalysisResultView, ResourceNode} from "@/shared/types/analysis";
import {fullRangeForTool, qualityPolicyBody, toolLimit, clampAnalysisRange} from "./rangeLimits";

ensureCatalogLoaded();

function collectMetrics(saved: Record<string, unknown>): AnalysisResultView["metrics"] {
  const entries = saved.metric_entries;
  if (Array.isArray(entries) && entries.length) {
    return entries.map(item => {
      const row = item as Record<string, unknown>;
      return {
        name: String(row.name || "metric"),
        value: (row.value as number | string | null | undefined) ?? null,
        unit: (row.unit as string | null | undefined) ?? null,
      };
    });
  }
  const metrics = (saved.metrics || {}) as Record<string, unknown>;
  const units = (saved.metric_units || {}) as Record<string, string>;
  return Object.entries(metrics)
    .filter(([, value]) => value === null || typeof value !== "object")
    .map(([name, value]) => ({
      name,
      value: value as number | string | null,
      unit: units[name] ?? null,
    }));
}

function toResultView(raw: Record<string, unknown>): AnalysisResultView {
  const features: Array<Record<string, unknown>> = [];
  const metricsObj = (raw.metrics || {}) as Record<string, unknown>;
  for (const key of ["peaks", "harmonics", "bands"] as const) {
    const rows = metricsObj[key];
    if (Array.isArray(rows)) features.push(...rows as Array<Record<string, unknown>>);
  }
  const derivedId = (metricsObj.derived as Record<string, unknown> | undefined)?.dataset_id;
  return {
    analysisResultId: String(raw.analysis_result_id || raw.id || ""),
    analysisRunId: raw.analysis_run_id ? String(raw.analysis_run_id) : undefined,
    analysisType: String(raw.tool || raw.analysis_type || "analysis"),
    algorithmVersion: raw.algorithm_version ? String(raw.algorithm_version) : undefined,
    metrics: collectMetrics(raw),
    tables: features,
    charts: [],
    derivedSignalRefs: derivedId ? [String(derivedId)] : [],
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String) : [],
    parameters: raw.request as Record<string, unknown> | undefined,
    provenance: {
      sources: raw.sources,
      created_at: raw.created_at,
      series_ref: raw.series_ref,
      series_count: raw.series_count,
      series_columns: metricsObj.series_columns,
    },
  };
}

function binsToSeries(bins: SeriesBin[], color: string, name: string): {
  frame: DisplayFrame;
  series: WaveformSeries[];
} {
  const points = bins.map((bin, index) => {
    const value = typeof bin[1] === "number" ? bin[1] : Number(bin[0]);
    return {
      sample_index: index,
      min: Number.isFinite(value) ? value : null,
      max: Number.isFinite(value) ? value : null,
    };
  });
  const frame: DisplayFrame = {
    first_sample_index: 0,
    last_sample_index: Math.max(0, points.length - 1),
    time_start_ns: 0,
    time_end_ns: Math.max(1, points.length - 1),
    decimation: {
      method: "series",
      source_samples: points.length,
      display_points: points.length,
    },
  };
  return {frame, series: [{color, name, points}]};
}

function metricMap(result: AnalysisResultView): Record<string, number | string | null> {
  return Object.fromEntries(result.metrics.map(entry => [entry.name, entry.value]));
}

function stftMetricsFromResult(result: AnalysisResultView): StftMetrics {
  const metrics = metricMap(result);
  const asNumber = (name: string) => {
    const value = Number(metrics[name]);
    return Number.isFinite(value) ? value : undefined;
  };
  return {
    rate_hz: asNumber("rate_hz"),
    frame_count: asNumber("frame_count"),
    bin_count: asNumber("bin_count"),
    frequency_resolution_hz: asNumber("frequency_resolution_hz"),
    time_resolution_s: asNumber("time_resolution_s"),
  };
}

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
  const presentationOverride = useWorkspaceStore(state => state.presentationOverride);
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const analysisRange = useWorkspaceStore(state => state.analysisRange);
  const qualityPolicy = useWorkspaceStore(state => state.qualityPolicy);
  const navWidth = useWorkspaceStore(state => state.navWidth);
  const inspectorWidth = useWorkspaceStore(state => state.inspectorWidth);
  const dockHeight = useWorkspaceStore(state => state.dockHeight);
  const leftTab = useWorkspaceStore(state => state.leftTab);
  const setLeftTab = useWorkspaceStore(state => state.setLeftTab);
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const setSelectedDatasetId = useWorkspaceStore(state => state.setSelectedDatasetId);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const setAnalysisRange = useWorkspaceStore(state => state.setAnalysisRange);
  const setMessage = useWorkspaceStore(state => state.setMessage);
  const message = useWorkspaceStore(state => state.message);

  const tool = getTool(toolId);
  const [inspection, setInspection] = useState<DatasetInspection | null>(null);
  const [activeResult, setActiveResult] = useState<AnalysisResultView | null>(null);
  const [artifactByResult, setArtifactByResult] = useState<Record<string, string>>({});
  const [timeSeries, setTimeSeries] = useState<WaveformSeries[]>([]);
  const [timeFrame, setTimeFrame] = useState<DisplayFrame | null>(null);
  const [resultPanel, setResultPanel] = useState<PanelSpec | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    if (!tool) return;
    if (Object.keys(draft).length === 0) setParameterDraft(defaultValues(tool.parametersSchema));
  }, [tool, draft, setParameterDraft]);

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: fetchProjects,
  });
  const projectId = projectsQuery.data?.[0]?.id;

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

  const openDataset = useCallback(async (datasetId: string) => {
    setResultPanel(null);
    const next = await inspectDataset(datasetId);
    setInspection(next);
    setSelectedDatasetId(datasetId);
    const firstChannel = next.channels[0]?.channel_id;
    setSelectedChannelIds(firstChannel ? [firstChannel] : []);
    // Classic openDataset: full sample span capped by toolLimit (not min(2048)).
    setAnalysisRange(fullRangeForTool({first: next.first, end: next.end}, toolId));
  }, [setAnalysisRange, setSelectedChannelIds, setSelectedDatasetId, toolId]);

  useEffect(() => {
    const items = datasetsQuery.data || [];
    if (!selectedDatasetId && items.length) {
      const preferred = items.find(item => item.status === "complete") || items[0];
      if (preferred) void openDataset(preferred.dataset_id);
    }
  }, [datasetsQuery.data, openDataset, selectedDatasetId]);

  useEffect(() => {
    const map: Record<string, string> = {};
    for (const run of runsQuery.data || []) {
      if (run.analysis_run_id && run.artifact_id) map[run.analysis_run_id] = run.artifact_id;
    }
    setArtifactByResult(map);
  }, [runsQuery.data]);

  useEffect(() => {
    if (!selectedResultId) return;
    const artifactId = artifactByResult[selectedResultId];
    if (!artifactId) return;
    void readArtifactContent(artifactId)
      .then(raw => setActiveResult(toResultView(raw)))
      .catch(error => setMessage(error instanceof Error ? error.message : String(error)));
  }, [selectedResultId, artifactByResult, setMessage]);

  // Re-cap analysis window when the active tool's limit changes (classic updateToolPanels).
  useEffect(() => {
    if (!inspection) return;
    const current = useWorkspaceStore.getState().analysisRange;
    setAnalysisRange(clampAnalysisRange(
      current.first,
      current.count,
      {first: inspection.first, end: inspection.end},
      toolLimit(toolId),
    ));
  }, [toolId, inspection, setAnalysisRange]);

  useEffect(() => {
    if (!inspection || !selectedChannelIds.length) {
      setTimeSeries([]);
      setTimeFrame(null);
      return;
    }
    let cancelled = false;
    const token = getAuthToken();
    const start = inspection.first;
    const count = Math.min(65536, inspection.end - inspection.first);
    void (async () => {
      try {
        const series: WaveformSeries[] = [];
        for (const [index, channelId] of selectedChannelIds.entries()) {
          const channel = inspection.channels.find(item => item.channel_id === channelId);
          const points = await fetchEnvelope(
            inspection.dataset_id,
            channelId,
            start,
            count,
            token,
          );
          if (cancelled) return;
          series.push({
            color: COLORS[index % COLORS.length],
            name: channel?.name || channelId,
            points,
          });
        }
        if (cancelled) return;
        setTimeSeries(series);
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
  }, [inspection, selectedChannelIds, setMessage]);

  useEffect(() => {
    if (!activeResult) {
      setResultPanel(null);
      return;
    }
    const seriesRef = activeResult.provenance?.series_ref;
    if (typeof seriesRef !== "string" || !seriesRef) {
      setResultPanel(null);
      return;
    }
    let cancelled = false;
    void fetchAllSeriesBins(seriesRef, Number(activeResult.provenance?.series_count || 0))
      .then(bins => {
        if (cancelled || !bins.length) return;
        if (activeResult.analysisType === "stft" || isStftFrames(bins)) {
          if (!isStftFrames(bins)) return;
          setResultPanel({
            id: "result",
            kind: "spectrogram",
            title: "时频图 (STFT)",
            frames: bins,
            metrics: stftMetricsFromResult(activeResult),
          });
        } else {
          const plotted = binsToSeries(bins, COLORS[1], activeResult.analysisType);
          const spacing = Number(metricMap(activeResult).frequency_resolution_hz);
          setResultPanel({
            id: "result",
            kind: "waveform",
            title: `${activeResult.analysisType} 结果`,
            frame: plotted.frame,
            series: plotted.series,
            axisLabel: Number.isFinite(spacing) && spacing > 0
              ? index => `${(index * spacing).toPrecision(4)} Hz`
              : undefined,
          });
        }
        if (tool?.presentation.defaultLayout === "focus"
          || tool?.presentation.defaultLayout === "stack"
          || tool?.presentation.defaultLayout === "grid") {
          setChartLayout(tool.presentation.defaultLayout === "focus" ? "stack" : tool.presentation.defaultLayout === "grid" ? "grid" : "stack");
        }
      })
      .catch(error => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [activeResult, setChartLayout, setMessage, tool]);

  const resourceTree = useMemo<ResourceNode[]>(() => {
    const items = datasetsQuery.data || [];
    const originals = items.filter(item => item.source_type !== "derived");
    const derived = items.filter(item => item.source_type === "derived");
    const runs = (runsQuery.data || []).filter(run => run.status === "succeeded" && run.artifact_id);

    const toNode = (item: typeof items[number], kind: "dataset" | "derived_signal"): ResourceNode => ({
      id: item.dataset_id,
      kind,
      label: item.label || item.dataset_id.slice(0, 8),
      meta: item.operation || item.source_type || item.status,
      payload: {datasetId: item.dataset_id},
      children: inspection && inspection.dataset_id === item.dataset_id
        ? inspection.channels.map(channel => ({
          id: channel.channel_id,
          kind: "view" as const,
          label: channel.name || channel.channel_id,
          meta: channel.unit || undefined,
        }))
        : undefined,
    });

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
        children: runs.map(run => ({
          id: run.analysis_run_id,
          kind: "analysis_result" as const,
          label: `${run.tool} · ${(run.label || run.analysis_run_id).slice(0, 18)}`,
          meta: run.status,
        })),
      },
    ];
  }, [datasetsQuery.data, inspection, runsQuery.data]);

  const presentation = tool
    ? resolvePresentation(
      tool.presentation,
      presentationOverride,
      "time",
      outputDomainForTool(tool),
    )
    : "metrics";

  const runMutation = useMutation({
    mutationFn: async () => {
      if (!tool) throw new Error("未选择工具");
      if (!projectId) throw new Error("未找到项目");
      if (!inspection) throw new Error("请先打开数据集");
      const channelId = selectedChannelIds[0] || inspection.channels[0]?.channel_id;
      if (!channelId) throw new Error("请选择通道");
      const errors = validateClient(tool.parametersSchema, draft);
      if (errors.length) throw new Error(errors[0]);

      const toolBody = tool.buildRequest(draft);
      const body: Record<string, unknown> = {
        ...toolBody,
        count: analysisRange.count,
        quality_policy: qualityPolicyBody(qualityPolicy),
        input: {
          dataset_id: inspection.dataset_id,
          manifest_hash: inspection.manifest_hash,
          channel_id: channelId,
          first: analysisRange.first,
        },
      };
      return createAnalysisRun(projectId, body);
    },
    onSuccess: async task => {
      setMessage("分析完成");
      await queryClient.invalidateQueries({queryKey: ["datasets"]});
      await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
      const artifactId = String(task.artifact_id || "");
      if (artifactId) {
        const raw = await readArtifactContent(artifactId);
        const view = toResultView(raw);
        setActiveResult(view);
        if (view.analysisResultId) setSelectedResultId(view.analysisResultId);
      }
      if (tool?.presentation.createDerivedSignal) {
        await datasetsQuery.refetch();
      }
    },
    onError: error => {
      setMessage(error instanceof Error ? error.message : String(error));
    },
  });

  const panels = useMemo(() => {
    const list: PanelSpec[] = [];
    if (timeFrame && timeSeries.length) {
      list.push({
        id: "time",
        kind: "waveform",
        title: "时域",
        frame: timeFrame,
        series: timeSeries,
      });
    }
    if (resultPanel && (presentation === "focus" || presentation === "stack" || presentation === "grid")) {
      list.push(resultPanel);
    }
    return list;
  }, [presentation, resultPanel, timeFrame, timeSeries]);

  return (
    <main
      className="workbench-shell"
      style={{
        ["--nav" as string]: `${navWidth}px`,
        ["--insp" as string]: `${inspectorWidth}px`,
        ["--dock" as string]: `${dockHeight}px`,
      }}
    >
      <header className="workbench-top">
        <div className="brand-row">
          <strong>ServoBuddy</strong>
          <nav>
            <a href="/">监视器</a>
            <a href="/workbench/" aria-current="page">分析</a>
            <a href="/analysis">经典分析</a>
          </nav>
        </div>
        <ToolLibrary />
        <div className="run-row">
          <span className="muted" aria-live="polite">
            {tool ? `当前：${tool.name}` : "未选择工具"}
            {message ? ` · ${message}` : ""}
          </span>
          <div className="run-actions">
            <button type="button" onClick={() => setImportOpen(true)}>导入数据</button>
            <button
              type="button"
              className="primary"
              disabled={runMutation.isPending || !tool}
              onClick={() => runMutation.mutate()}
            >
              {tool?.presentation.createDerivedSignal ? "生成派生" : "运行分析"}
            </button>
          </div>
        </div>
      </header>

      <ImportWizard
        open={importOpen}
        projectId={projectId}
        onClose={() => setImportOpen(false)}
        onMessage={setMessage}
        onImported={(datasetId, notice) => {
          void (async () => {
            await queryClient.invalidateQueries({queryKey: ["datasets"]});
            await queryClient.invalidateQueries({queryKey: ["analysis-runs"]});
            await openDataset(datasetId);
            setMessage(notice);
          })();
        }}
      />

      <aside className="nav-dock">
        <div className="dock-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={leftTab === "resources"} onClick={() => setLeftTab("resources")}>资源</button>
          <button type="button" role="tab" aria-selected={leftTab === "history"} onClick={() => setLeftTab("history")}>历史</button>
        </div>
        {leftTab === "resources" ? (
          <ResourceTree tree={resourceTree} onOpenDataset={id => void openDataset(id)} />
        ) : (
          <ResourceTree
            tree={resourceTree.filter(node => node.id === "results")}
            onOpenDataset={id => void openDataset(id)}
          />
        )}
      </aside>

      <ChartWorkspace
        title="分析画布"
        subtitle={inspection
          ? `${inspection.label || inspection.dataset_id.slice(0, 8)} · ${inspection.end - inspection.first} 样本 · ${inspection.rate_hz || "?"} Hz`
          : "请选择数据集"}
        mode={presentation}
        panels={panels}
        overview={{frame: timeFrame, series: timeSeries}}
        sampleSpan={inspection
          ? {first: inspection.first, end: inspection.end, time_base: inspection.time_base}
          : null}
      />

      <ContextInspector
        tool={tool}
        result={activeResult}
        datasetLabel={inspection?.label || inspection?.dataset_id}
      />

      <ResultInspector
        result={activeResult}
        inspection={inspection}
        channelId={selectedChannelIds[0]}
      />
    </main>
  );
}
