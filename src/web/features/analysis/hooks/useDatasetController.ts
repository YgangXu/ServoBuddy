import {useCallback, useRef, type MutableRefObject} from "react";
import {useWorkspaceStore} from "@/core/workspace/store";
import {inspectDataset, type DatasetInspection} from "@/services/api/datasets";
import {
  COLORS,
  buildFrame,
  fetchEnvelope,
  type DisplayFrame,
  type WaveformSeries,
} from "@/services/api/samples";
import {getAuthToken} from "@/services/api/client";

type ParentPreview = {
  title: string;
  frame: DisplayFrame;
  series: WaveformSeries[];
} | null;

/** Opens a dataset canvas: inspect, parent overlay, and per-tab channel seed. */
export function useDatasetController(input: {
  inspection: DatasetInspection | null;
  selectedDatasetId?: string;
  toolId?: string;
  openSequence: MutableRefObject<number>;
  setInspection: (next: DatasetInspection | null) => void;
  setChannelIndex: (update: (prev: Record<string, DatasetInspection["channels"]>) => Record<string, DatasetInspection["channels"]>) => void;
  setParentPreview: (preview: ParentPreview) => void;
  setMessage: (message: string) => void;
  exitComposite: () => void;
  clearResult: () => void;
  applyFullRange: (next: DatasetInspection, toolId?: string) => void;
  boardStart: (dataset: DatasetInspection) => void;
}) {
  const openOrFocusDatasetTab = useWorkspaceStore(state => state.openOrFocusDatasetTab);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setVisibleChannelIds = useWorkspaceStore(state => state.setVisibleChannelIds);
  const boardStartRef = useRef(input.boardStart);
  boardStartRef.current = input.boardStart;

  const openDataset = useCallback(async (
    datasetId: string,
    options?: {preserveChannels?: boolean; focusLive?: boolean; seedChannelId?: string},
  ) => {
    const labelHint = (target: DatasetInspection) => (
      target.label || target.dataset_id.slice(0, 8)
    );
    if (
      input.selectedDatasetId === datasetId
      && input.inspection?.dataset_id === datasetId
    ) {
      openOrFocusDatasetTab({datasetId, label: labelHint(input.inspection)});
      return input.inspection;
    }
    const seq = ++input.openSequence.current;
    const next = await inspectDataset(datasetId);
    if (seq !== input.openSequence.current) return;

    let nextParent: ParentPreview = null;
    const source = next.source as {
      type?: string;
      derivation?: {operation?: string; source_refs?: Array<{dataset_id: string; channel_id: string}>};
    } | undefined;
    if (source?.type === "derived" && source.derivation?.source_refs?.[0]) {
      const ref = source.derivation.source_refs[0];
      try {
        const parent = await inspectDataset(ref.dataset_id);
        if (seq !== input.openSequence.current) return;
        input.setChannelIndex(prev => ({...prev, [parent.dataset_id]: parent.channels}));
        const parentChannel = parent.channels.find(item => item.channel_id === ref.channel_id)
          || parent.channels[0];
        if (parentChannel) {
          const start = parent.first;
          const count = Math.min(65536, parent.end - parent.first);
          const points = await fetchEnvelope(
            parent.dataset_id,
            parentChannel.channel_id,
            start,
            count,
            getAuthToken(),
          );
          if (seq !== input.openSequence.current) return;
          nextParent = {
            title: `原始 · ${parentChannel.name || parentChannel.channel_id}`,
            frame: buildFrame(parent.time_base, start, count, points.length),
            series: [{color: COLORS[0], name: parentChannel.name || parentChannel.channel_id, points}],
          };
        }
      } catch (error) {
        input.setMessage(error instanceof Error ? error.message : String(error));
      }
    }

    input.clearResult();
    input.exitComposite();
    input.setParentPreview(nextParent);
    input.setInspection(next);
    input.setChannelIndex(prev => ({...prev, [datasetId]: next.channels}));
    const existed = useWorkspaceStore.getState().chartTabs.some(
      tab => tab.kind === "dataset" && tab.datasetId === datasetId,
    );
    openOrFocusDatasetTab({datasetId, label: labelHint(next)});
    if (!options?.preserveChannels && !existed) {
      const seed = options?.seedChannelId || next.channels[0]?.channel_id;
      if (seed) {
        setSelectedChannelIds([seed]);
        setVisibleChannelIds([seed]);
      } else {
        setSelectedChannelIds([]);
        setVisibleChannelIds([]);
      }
    }
    boardStartRef.current(next);
    if (!existed) {
      input.applyFullRange(next, input.toolId || "analysis.statistics");
    }
    useWorkspaceStore.setState({history: {past: [], future: []}});
    return next;
  }, [
    input.applyFullRange,
    input.clearResult,
    input.exitComposite,
    input.inspection,
    input.openSequence,
    input.selectedDatasetId,
    input.setChannelIndex,
    input.setInspection,
    input.setMessage,
    input.setParentPreview,
    input.toolId,
    openOrFocusDatasetTab,
    setSelectedChannelIds,
    setVisibleChannelIds,
  ]);

  return {openDataset};
}
