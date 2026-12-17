import {COLORS} from "@/services/api/samples";
import type {ResourceNode} from "@/shared/types/analysis";
import {resolveResourceSelection, useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tree: ResourceNode[];
  onOpenDataset: (datasetId: string) => void;
  /** Activate a channel under a dataset. multi=true adds/toggles overlay selection. */
  onActivateChannel?: (datasetId: string, channelId: string, multi: boolean) => void;
  onDeleteResult?: (resultId: string) => void;
  onDeleteDataset?: (datasetId: string, kind: "dataset" | "derived_signal") => void;
}

function tooltipFor(node: ResourceNode): string | undefined {
  const payload = node.payload as {titleHint?: string} | undefined;
  return payload?.titleHint || undefined;
}

export function ResourceTree({
  tree,
  onOpenDataset,
  onActivateChannel,
  onDeleteResult,
  onDeleteDataset,
}: Props) {
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);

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
                        const selected = selectedChannelIds.includes(child.id);
                        const colorIndex = selected
                          ? (
                            selectedChannelIds.indexOf(child.id)
                            + (node.kind === "derived_signal" ? 1 : 0)
                          ) % COLORS.length
                          : -1;
                        return (
                          <li key={child.id}>
                            <button
                              type="button"
                              className={`channel-row${selected ? " is-selected" : ""}`}
                              title={[
                                child.label,
                                child.meta,
                                "单击选择；Ctrl/⌘ 单击叠加到同一张图",
                              ].filter(Boolean).join(" · ")}
                              aria-label={child.label}
                              aria-pressed={selected}
                              aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                              onClick={event => {
                                const multi = event.metaKey || event.ctrlKey || event.shiftKey;
                                if (onActivateChannel) {
                                  onActivateChannel(datasetId, child.id, multi);
                                  return;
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
                            </button>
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
