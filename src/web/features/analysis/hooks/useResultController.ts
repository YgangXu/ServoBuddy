import {useCallback, useEffect, useRef, useState} from "react";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import {defaultGroupLayout, resultGroupLabel} from "@/core/workspace/analysisGroups";
import {noteBackgroundError, useWorkspaceStore} from "@/core/workspace/store";
import {COLORS, fetchAllSeriesBins, isStftFrames, type SeriesBin} from "@/services/api/samples";
import {readArtifactContent} from "@/services/api/datasets";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {PanelSpec} from "../ChartWorkspace";
import {measuredPanel} from "../resultPanels";
import {columnSeries, metricMap, stftMetricsFromResult, toResultView} from "../resultModel";

interface RunRef {
  analysis_run_id?: string;
  artifact_id?: string;
}

/** Owns analysis-result state, artifact presentation, and result chart panels. */
export function useResultController(input: {
  runs: RunRef[] | undefined;
  selectedResultId?: string;
  live: boolean;
  activeChartTabId: string;
  spectralColumn: number;
  tool?: ToolDefinition;
  setMessage: (message: string) => void;
}) {
  const setChartLayout = useWorkspaceStore(state => state.setChartLayout);
  const openOrFocusChartTab = useWorkspaceStore(state => state.openOrFocusChartTab);
  const setDockCollapsed = useWorkspaceStore(state => state.setDockCollapsed);
  const [activeResult, setActiveResult] = useState<AnalysisResultView | null>(null);
  const [rawArtifact, setRawArtifact] = useState<Record<string, unknown> | null>(null);
  const [artifactByResult, setArtifactByResult] = useState<Record<string, string>>({});
  const [resultPanels, setResultPanels] = useState<PanelSpec[]>([]);
  const artifactSequence = useRef(0);
  const presentedArtifactId = useRef<string | null>(null);

  const clearResult = useCallback(() => {
    artifactSequence.current += 1;
    setResultPanels([]);
    setActiveResult(null);
    setRawArtifact(null);
  }, []);

  useEffect(() => {
    const map: Record<string, string> = {};
    for (const run of input.runs || []) {
      if (run.analysis_run_id && run.artifact_id) map[run.analysis_run_id] = run.artifact_id;
    }
    setArtifactByResult(map);
  }, [input.runs]);

  const presentArtifact = useCallback(async (artifactId: string, requestedResult?: string) => {
    if (presentedArtifactId.current === artifactId) return null;
    const sequence = ++artifactSequence.current;
    const raw = await readArtifactContent(artifactId);
    if (sequence !== artifactSequence.current) return null;
    if (requestedResult && useWorkspaceStore.getState().selectedResultId !== requestedResult) return null;
    setResultPanels([]);
    const view = toResultView(raw);
    const sources = (raw.sources as Array<{channel_name?: string; channel_id?: string}> | undefined) || [];
    const channelNames = sources
      .map(source => source.channel_name || source.channel_id || "")
      .filter(Boolean);
    const groupLayout = defaultGroupLayout(view.analysisType, String(view.parameters?.view || ""));
    if (groupLayout === "linked-stack" || groupLayout === "process-stack") {
      setChartLayout("stack");
    } else {
      setChartLayout("single");
    }
    presentedArtifactId.current = artifactId;
    setRawArtifact(raw);
    setActiveResult(view);
    setDockCollapsed(false);
    if (view.analysisResultId) {
      openOrFocusChartTab({
        resultId: view.analysisResultId,
        label: resultGroupLabel({
          analysisType: view.analysisType,
          channelNames,
          view: String(view.parameters?.view || ""),
        }),
      });
    }
    return view;
  }, [openOrFocusChartTab, setChartLayout, setDockCollapsed]);

  useEffect(() => {
    if (!input.selectedResultId) return;
    const artifactId = artifactByResult[input.selectedResultId];
    if (!artifactId || presentedArtifactId.current === artifactId) return;
    if (input.live) {
      const hasTab = useWorkspaceStore.getState().chartTabs.some(
        tab => tab.kind === "result" && tab.resultId === input.selectedResultId,
      );
      if (hasTab) return;
    }
    presentedArtifactId.current = null;
    setResultPanels([]);
    setActiveResult(null);
    setRawArtifact(null);
    void presentArtifact(artifactId, input.selectedResultId)
      .catch(error => noteBackgroundError(error, input.setMessage));
  }, [
    input.selectedResultId,
    artifactByResult,
    presentArtifact,
    input.setMessage,
    input.activeChartTabId,
    input.live,
  ]);

  const wasObserveRef = useRef(input.live);
  useEffect(() => {
    const leftResult = !wasObserveRef.current && input.live;
    wasObserveRef.current = input.live;
    if (!input.live || !leftResult) return;
    setResultPanels([]);
    setActiveResult(null);
    setRawArtifact(null);
    presentedArtifactId.current = null;
  }, [input.activeChartTabId, input.live]);

  useEffect(() => {
    if (!activeResult) {
      setResultPanels([]);
      return;
    }
    if (rawArtifact && ["response", "scatter"].includes(activeResult.analysisType)) {
      const mode = activeResult.analysisType === "scatter"
        ? "scatter"
        : activeResult.parameters?.view === "nyquist" ? "nyquist" : "bode";
      setResultPanels([measuredPanel(rawArtifact, mode)]);
      setChartLayout("single");
      return;
    }
    const seriesRef = activeResult.provenance?.series_ref;
    const savedBins = rawArtifact?.bins;
    const inlineBins = Array.isArray(savedBins) ? savedBins as SeriesBin[] : null;
    const seriesCount = Number(activeResult.provenance?.series_count || 0);
    if (!inlineBins && (typeof seriesRef !== "string" || !seriesRef.startsWith("/") || seriesCount <= 0)) {
      setResultPanels([]);
      return;
    }
    let cancelled = false;
    void (inlineBins ? Promise.resolve(inlineBins)
      : fetchAllSeriesBins(seriesRef as string, seriesCount))
      .then(bins => {
        if (cancelled || !bins.length) return;
        if (activeResult.analysisType === "stft" || isStftFrames(bins)) {
          if (!isStftFrames(bins)) return;
          setResultPanels([{
            id: "result",
            kind: "spectrogram",
            title: "时频图 (STFT)",
            frames: bins,
            metrics: stftMetricsFromResult(activeResult),
          }]);
        } else if (activeResult.analysisType === "fft") {
          const spacing = Number(metricMap(activeResult).frequency_resolution_hz);
          const axis = Number.isFinite(spacing) && spacing > 0
            ? (index: number) => `${(index * spacing).toPrecision(4)} Hz`
            : undefined;
          const seriesUnits = (rawArtifact?.metrics as {series_units?: string[]})?.series_units;
          const scale = String(metricMap(activeResult).scale || "");
          const amplitudeTitle = scale === "rmsTone" ? "谱线 RMS" : scale === "powerPerBin" ? "谱线功率" : "幅度谱";
          const amplitude = columnSeries(bins, 1, COLORS[1], amplitudeTitle + (seriesUnits?.[1] ? ` ${seriesUnits[1]}` : ""));
          const column = activeResult.parameters?.view === "psd" ? 2 : input.spectralColumn;
          const second = columnSeries(
            bins,
            column,
            COLORS[2],
            seriesUnits?.[column] || "频谱",
          );
          const secondTitle = activeResult.parameters?.view === "psd"
            ? "功率谱密度"
            : input.spectralColumn === 3 ? "幅值谱密度"
              : input.spectralColumn === 4 ? "相位" : "功率谱密度";
          const spectra: PanelSpec[] = [
            {
              id: "amplitude",
              kind: "waveform",
              title: amplitudeTitle,
              frame: amplitude.frame,
              series: amplitude.series,
              axisLabel: axis,
            },
            {
              id: "psd",
              kind: "waveform",
              title: secondTitle,
              frame: second.frame,
              series: second.series,
              axisLabel: axis,
            },
          ];
          setResultPanels(activeResult.parameters?.view === "psd" ? spectra.reverse() : spectra);
          setChartLayout("stack");
          return;
        } else {
          const plotted = columnSeries(bins, 1, COLORS[1], activeResult.analysisType);
          setResultPanels([{
            id: "result",
            kind: "waveform",
            title: `${activeResult.analysisType} · 滞后（样本）`,
            frame: plotted.frame,
            series: plotted.series,
            axisLabel: index => String(Number(bins[0][0]) + Math.round(index)) + " 样本",
          }]);
        }
        const layout = input.tool?.presentation.defaultLayout;
        if (layout === "focus" || layout === "stack" || layout === "grid") {
          setChartLayout(layout === "grid" ? "grid" : "stack");
        }
      })
      .catch(error => {
        if (!cancelled) noteBackgroundError(error, input.setMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [activeResult, rawArtifact, setChartLayout, input.setMessage, input.spectralColumn, input.tool]);

  return {
    activeResult,
    setActiveResult,
    rawArtifact,
    setRawArtifact,
    artifactByResult,
    setArtifactByResult,
    resultPanels,
    setResultPanels,
    presentArtifact,
    clearResult,
    artifactSequence,
    presentedArtifactId,
  };
}
