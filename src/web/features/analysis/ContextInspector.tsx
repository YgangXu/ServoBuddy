import {useMemo, type ReactNode} from "react";
import type {ToolDefinition} from "@/core/tool-runtime/registry";
import type {AnalysisResultView} from "@/shared/types/analysis";
import type {DatasetInspection, DatasetSummary} from "@/services/api/datasets";
import {
  INSPECTOR_PANES,
  currentObjectLabel,
  type InspectorPane,
} from "@/core/workspace/inspectorModel";
import {useWorkspaceStore} from "@/core/workspace/store";
import {operationLabel} from "./resourceLabels";
import {ParamsPane} from "./inspector/ParamsPane";
import {ChartPane} from "./inspector/ChartPane";
import {SourcePane} from "./inspector/SourcePane";

interface Props {
  datasets?: DatasetSummary[];
  boardSettings?: React.ReactNode;
  tool?: ToolDefinition;
  result?: AnalysisResultView | null;
  inspection?: DatasetInspection | null;
  datasetLabel?: string;
  processChain?: ReactNode;
}

/**
 * Property inspector shell: 参数 / 图形 / 来源.
 * Selection → default pane is owned by inspectorModel + workspace store.
 * Pane bodies are isolated so each can grow independently.
 */
export function ContextInspector({
  boardSettings,
  datasets = [],
  tool,
  result,
  inspection,
  datasetLabel,
  processChain,
}: Props) {
  const context = useWorkspaceStore(state => state.inspectorContext);
  const pane = useWorkspaceStore(state => state.inspectorPane);
  const setInspectorPane = useWorkspaceStore(state => state.setInspectorPane);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const inspectorCollapsed = useWorkspaceStore(state => state.inspectorCollapsed);
  const setInspectorCollapsed = useWorkspaceStore(state => state.setInspectorCollapsed);

  const channelNames = useMemo(() => {
    if (!inspection) return [];
    return selectedChannelIds
      .map(id => inspection.channels.find(channel => channel.channel_id === id))
      .filter(Boolean)
      .map(channel => channel!.name || channel!.channel_id);
  }, [inspection, selectedChannelIds]);

  const sourceMeta = inspection?.source as {
    operation?: string;
    derivation?: {operation?: string};
  } | undefined;

  const objectLabel = currentObjectLabel({
    context,
    toolName: tool?.name,
    datasetLabel,
    resultType: result?.analysisType,
    channelNames,
    derivedOperationLabel: operationLabel(
      sourceMeta?.derivation?.operation || sourceMeta?.operation,
    ),
  });

  if (inspectorCollapsed) {
    return (
      <aside className="context-inspector is-collapsed" aria-label="属性检查器">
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

  if (boardSettings) {
    return (
      <aside className="context-inspector" aria-label="属性检查器">
        <header className="panel-head">
          <h2>综合分析</h2>
          <button type="button" aria-label="折叠属性区" onClick={() => setInspectorCollapsed(true)}>⟩</button>
        </header>
        {boardSettings}
      </aside>
    );
  }

  return (
    <aside className="context-inspector" aria-label="属性检查器">
      <header className="panel-head">
        <div>
          <h2>属性检查器</h2>
          <p className="muted inspector-object" title={objectLabel}>
            当前：{objectLabel}
          </p>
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

      <div className="dock-tabs inspector-panes" role="tablist" aria-label="属性页签">
        {INSPECTOR_PANES.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={pane === item.id}
            onClick={() => setInspectorPane(item.id as InspectorPane)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="inspector-stack">
        {pane === "params" ? (
          <ParamsPane
            tool={tool}
            datasets={datasets}
            inspection={inspection}
            channelNames={channelNames}
            channelIds={selectedChannelIds}
          />
        ) : null}
        {pane === "chart" ? <ChartPane tool={tool} result={result} /> : null}
        {pane === "source" ? (
          <SourcePane
            context={context}
            inspection={inspection}
            result={result}
            datasetLabel={datasetLabel}
            channelNames={channelNames}
            processChain={processChain}
          />
        ) : null}
      </div>
    </aside>
  );
}
