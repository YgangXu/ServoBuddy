import {COLORS} from "@/services/api/samples";
import type {ResourceNode} from "@/shared/types/analysis";
import {datasetChartTabId} from "@/core/workspace/chartTabs";
import {resolveResourceSelection, useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tree: ResourceNode[];
  onOpenDataset: (datasetId: string) => void;
  /** Select channel as analysis input. multi=true adds/toggles with Ctrl/⌘. */
  onActivateChannel?: (datasetId: string, channelId: string, multi: boolean) => void;
  onDeleteResult?: (resultId: string) => void;
  onDeleteDataset?: (datasetId: string, kind: "dataset" | "derived_signal") => void;
}

function tooltipFor(node: ResourceNode): string | undefined {
  const payload = node.payload as {titleHint?: string} | undefined;
  return payload?.titleHint || undefined;
}

/**
 * Channel row: checkbox = chart visibility; name click = analysis selection.
 * These must stay independent (display ≠ select ≠ analysis input roles).
 * Checkbox state is per-dataset View bag so switching canvases does not blank siblings.
 */
export function ResourceTree({
  tree,
  onOpenDataset,
  onActivateChannel,
  onDeleteResult,
  onDeleteDataset,
}: Props) {
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const visibleChannelIds = useWorkspaceStore(state => state.visibleChannelIds);
  const canvasViews = useWorkspaceStore(state => state.canvasViews);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);
  const toggleVisibleChannel = useWorkspaceStore(state => state.toggleVisibleChannel);

  const visibleForDataset = (datasetId: string) => {
    const stored = canvasViews[datasetChartTabId(datasetId)]?.visibleChannelIds;
    if (stored) return stored;
    if (selectedDatasetId === datasetId) return visibleChannelIds;
    return [] as string[];
  };

  return (
    <div className="resource-tree" aria-label="数据资源树">
      {tree.map(group => (
        <section key={group.id} className="resource-group">
          <h3>
            {group.label}
            {group.children?.length ? (
              <span className="resource-count muted">{group.children.length}</span>
            ) : null}
          </h3>
          {!group.children?.length ? (
            <p className="muted">暂无</p>
          ) : (
            <ul>
              {group.children.map(node => {
                const datasetId = String(node.payload?.datasetId || node.id);
                const datasetVisible = node.kind === "analysis_result"
                  ? visibleChannelIds
                  : visibleForDataset(datasetId);
                return (
                <li key={node.id}>
                  <div className="resource-row">
                    <button
                      type="button"
                      className="resource-item"
                      title={tooltipFor(node)}
                      aria-pressed={
                        node.kind === "analysis_result"
                          ? node.id === selectedResultId
                          : node.id === selectedDatasetId
                      }
                      onClick={() => {
                        if (node.kind === "analysis_result") {
                          setSelectedResultId(node.id);
                          return;
                        }
                        if (node.kind === "dataset" || node.kind === "derived_signal") {
                          onOpenDataset(datasetId);
                          setInspectorContext(resolveResourceSelection({
                            kind: node.kind,
                            toolId: useWorkspaceStore.getState().toolId,
                          }));
                        }
                      }}
                    >
                      <span className="resource-item-label">{node.label}</span>
                      {node.kind === "analysis_result" && node.meta ? (
                        <small className="muted">{node.meta}</small>
                      ) : null}
                    </button>
                    {node.kind === "analysis_result" && onDeleteResult ? (
                      <button
                        type="button"
                        className="resource-delete"
                        aria-label={`删除 ${node.label}`}
                        title="彻底删除此分析结果"
                        onClick={event => {
                          event.stopPropagation();
                          onDeleteResult(node.id);
                        }}
                      >
                        删除
                      </button>
                    ) : null}
                    {(node.kind === "dataset" || node.kind === "derived_signal") && onDeleteDataset ? (
                      <button
                        type="button"
                        className="resource-delete"
                        aria-label={`删除 ${node.label}`}
                        title={node.kind === "derived_signal" ? "彻底删除此派生信号" : "彻底删除此数据集"}
                        onClick={event => {
                          event.stopPropagation();
                          const kind = node.kind === "derived_signal" ? "derived_signal" as const : "dataset" as const;
                          onDeleteDataset(datasetId, kind);
                        }}
                      >
                        删除
                      </button>
                    ) : null}
                  </div>
                  {node.children?.length ? (
                    <ul className="channel-list" aria-label="通道">
                      {node.children.map(child => {
                        const selected = selectedDatasetId === datasetId
                          && selectedChannelIds.includes(child.id);
                        const visible = datasetVisible.includes(child.id);
                        const colorIndex = visible
                          ? (
                            datasetVisible.indexOf(child.id)
                            + (node.kind === "derived_signal" ? 1 : 0)
                          ) % COLORS.length
                          : -1;
                        return (
                          <li key={child.id}>
                            <div className={`channel-row${selected ? " is-selected" : ""}${visible ? " is-visible" : ""}`}>
                              <input
                                type="checkbox"
                                className="channel-visible"
                                aria-label={`显示 ${child.label}`}
                                title="在数据观察图中显示/隐藏"
                                checked={visible}
                                onChange={() => toggleVisibleChannel(child.id, datasetId)}
                              />
                              <button
                                type="button"
                                className="channel-select"
                                title={[
                                  child.label,
                                  child.meta,
                                  "单击选为分析输入，再点取消；Ctrl/⌘ 多选；勾选控制曲线显隐",
                                ].filter(Boolean).join(" · ")}
                                aria-label={child.label}
                                aria-pressed={selected}
                                aria-current={selected && selectedChannelIds[0] === child.id ? "true" : "false"}
                                onClick={event => {
                                  const multi = event.metaKey || event.ctrlKey || event.shiftKey;
                                  if (onActivateChannel) {
                                    onActivateChannel(datasetId, child.id, multi);
                                  }
                                }}
                              >
                                <span
                                  className="trace-color"
                                  aria-hidden="true"
                                  style={{
                                    background: colorIndex >= 0 ? COLORS[colorIndex] : "#c5d0dc",
                                  }}
                                />
                                <span className="channel-name">{child.label}</span>
                                {selected ? (
                                  <span className="channel-role muted">
                                    {selectedChannelIds[0] === child.id ? "主" : "辅"}
                                  </span>
                                ) : null}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
