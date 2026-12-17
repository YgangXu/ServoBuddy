import type {ResourceNode} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

interface Props {
  tree: ResourceNode[];
  onOpenDataset: (datasetId: string) => void;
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
      activate(selectedChannelIds.filter(id => id !== channelId));
    } else {
      activate([...selectedChannelIds, channelId]);
    }
  };

  return (
    <div className="resource-tree" aria-label="数据资源树">
      {tree.map(group => (
        <section key={group.id} className="resource-group">
          <h3>{group.label}</h3>
          {!group.children?.length ? (
            <p className="muted">暂无</p>
          ) : (
            <ul>
              {group.children.map(node => (
                <li key={node.id}>
                  <button
                    type="button"
                    className="resource-item"
                    aria-pressed={
                      node.kind === "analysis_result"
                        ? node.id === selectedResultId
                        : node.id === selectedDatasetId || selectedChannelIds.includes(node.id)
                    }
                    onClick={() => {
                      if (node.kind === "analysis_result") {
                        setSelectedResultId(node.id);
                        return;
                      }
                      if (node.kind === "dataset" || node.kind === "derived_signal") {
                        onOpenDataset(String(node.payload?.datasetId || node.id));
                        setInspectorContext(node.kind === "derived_signal" ? "derived" : "data");
                        return;
                      }
                      if (node.kind === "view") toggleChannel(node.id);
                    }}
                  >
                    <span>{node.label}</span>
                    {node.meta ? <small className="muted">{node.meta}</small> : null}
                  </button>
                  {node.children?.length ? (
                    <ul className="channel-list">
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
                            <button
                              type="button"
                              className="channel-primary"
                              title="设为主通道并保留已勾选的波形"
                              aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                              onClick={() => {
                                const rest = selectedChannelIds.filter(id => id !== child.id);
                                activate([child.id, ...rest]);
                              }}
                            >
                              {child.label}
                            </button>
                            {child.meta ? <small className="muted">{child.meta}</small> : null}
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
