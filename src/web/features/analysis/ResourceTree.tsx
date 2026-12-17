import {COLORS} from "@/services/api/samples";
import type {ResourceNode} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tree: ResourceNode[];
  onOpenDataset: (datasetId: string) => void;
}

function tooltipFor(node: ResourceNode): string | undefined {
  const payload = node.payload as {titleHint?: string} | undefined;
  return payload?.titleHint || undefined;
}

export function ResourceTree({tree, onOpenDataset}: Props) {
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);

  const setActiveTab = useWorkspaceStore(state => state.setActiveChartTab);
  const tabs = useWorkspaceStore(state => state.chartTabs);
  const activate = (ids: string[]) => {
    const live = tabs.find(tab => tab.kind === "live");
    if (live && selectedResultId) setActiveTab(live.id);
    setSelectedChannelIds(ids);
    setInspectorContext("tool");
  };

  const toggleChannel = (channelId: string) => {
    if (selectedChannelIds.includes(channelId)) {
      activate(selectedChannelIds.filter(id => id !== channelId));
    } else {
      activate([...selectedChannelIds, channelId]);
    }
  };

  const setChannels = (channelIds: string[]) => {
    activate(channelIds);
    setInspectorContext("data");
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
                const channelIds = (node.children || [])
                  .filter(child => child.kind === "view")
                  .map(child => child.id);
                const allSelected = channelIds.length > 0
                  && channelIds.every(id => selectedChannelIds.includes(id));
                return (
                  <li key={node.id}>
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
                          onOpenDataset(String(node.payload?.datasetId || node.id));
                          setInspectorContext(node.kind === "derived_signal" ? "derived" : "data");
                        }
                      }}
                    >
                      <span className="resource-item-label">{node.label}</span>
                      {node.kind === "analysis_result" && node.meta ? (
                        <small className="muted">{node.meta}</small>
                      ) : null}
                    </button>
                    {channelIds.length ? (
                      <div className="channel-toolbar">
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => setChannels(allSelected ? [] : channelIds)}
                        >
                          {allSelected ? "取消全选" : "全选通道"}
                        </button>
                      </div>
                    ) : null}
                    {node.children?.length ? (
                      <ul className="channel-list" aria-label="通道">
                        {node.children.map(child => (
                          <li key={child.id}>
                            <div className="channel-row">
                              <input
                                type="checkbox"
                                aria-label={`显示 ${child.label}`}
                                checked={selectedChannelIds.includes(child.id)}
                                onChange={() => toggleChannel(child.id)}
                              />
                              <span
                                className="trace-color"
                                aria-hidden="true"
                                style={{
                                  background: selectedChannelIds.includes(child.id)
                                    ? COLORS[(
                                      selectedChannelIds.indexOf(child.id)
                                      + (node.kind === "derived_signal" ? 1 : 0)
                                    ) % COLORS.length]
                                    : "#dbe3ed",
                                }}
                              />
                              <button
                                type="button"
                                className="channel-primary"
                                title={[child.label, child.meta, "点击单独显示，勾选可叠加"].filter(Boolean).join(" · ")}
                                aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                                onClick={() => activate([child.id])}
                              >
                                {child.label}
                              </button>
                            </div>
                          </li>
                        ))}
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
