import {COLORS} from "@/services/api/samples";
import type {ResourceNode} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tree: ResourceNode[];
  onOpenDataset: (datasetId: string) => void;
}

function tooltipFor(node: ResourceNode): string | undefined {
  const payload = node.payload as {titleHint?: string} | undefined;
  return payload?.titleHint || node.meta || undefined;
}

export function ResourceTree({tree, onOpenDataset}: Props) {
  const selectedDatasetId = useWorkspaceStore(state => state.selectedDatasetId);
  const selectedChannelIds = useWorkspaceStore(state => state.selectedChannelIds);
  const selectedResultId = useWorkspaceStore(state => state.selectedResultId);
  const setSelectedChannelIds = useWorkspaceStore(state => state.setSelectedChannelIds);
  const setSelectedResultId = useWorkspaceStore(state => state.setSelectedResultId);
  const setInspectorContext = useWorkspaceStore(state => state.setInspectorContext);

  const setActiveTab = useWorkspaceStore(state=>state.setActiveChartTab);
  const tabs = useWorkspaceStore(state=>state.chartTabs);
  const activate = (ids:string[])=>{
    if (!ids.length) return;
    const live=tabs.find(tab=>tab.kind==="live");
    if (live && selectedResultId) setActiveTab(live.id);
    setSelectedChannelIds(ids);
    setInspectorContext("tool");
  };

  const toggleChannel = (channelId: string) => {
    if (selectedChannelIds.includes(channelId)) {
      if (selectedChannelIds.length === 1) return;
      activate(selectedChannelIds.filter(id => id !== channelId));
    } else {
      activate([...selectedChannelIds, channelId]);
    }
  };

  return (
    <div className="resource-tree" aria-label="数据资源树">
      {tree.map(group => (
        <section key={group.id} className="resource-group">
          <h3>
            {group.label}
            <span className="resource-count muted">{group.children?.length || 0}</span>
          </h3>
          {!group.children?.length ? (
            <p className="muted">暂无</p>
          ) : (
            <ul>
              {group.children.map(node => (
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
                  {node.children?.length ? (
                    <ul className="channel-list" aria-label="通道">
                      {node.children.map(child => (
                        <li key={child.id}>
                          <div className="channel-row">
                            <input
                              type="checkbox"
                              aria-label={`显示 ${child.label}`}
                              aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                              disabled={selectedChannelIds.length===1 && selectedChannelIds[0]===child.id}
                              title="勾选叠加波形，至少保留一个主通道"
                              checked={selectedChannelIds.includes(child.id)}
                              onChange={() => toggleChannel(child.id)}
                            />
                            <span className="trace-color" aria-hidden="true" style={{
                              background:selectedChannelIds.includes(child.id)
                                ? COLORS[(selectedChannelIds.indexOf(child.id)+(node.kind==="derived_signal"?1:0))%COLORS.length]
                                : "#dbe3ed"
                            }}/>
                            <button
                              type="button"
                              className="channel-primary"
                              title={[child.label,child.meta,"点击单独显示，勾选可叠加"].filter(Boolean).join(" · ")}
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
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
