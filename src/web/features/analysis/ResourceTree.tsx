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

  const toggleChannel = (channelId: string) => {
    if (selectedChannelIds.includes(channelId)) {
      setSelectedChannelIds(selectedChannelIds.filter(id => id !== channelId));
    } else {
      setSelectedChannelIds([...selectedChannelIds, channelId]);
    }
    setInspectorContext("data");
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
                          <label className="channel-row">
                            <input
                              type="checkbox"
                              aria-label={`显示 ${child.label}`}
                              aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                              checked={selectedChannelIds.includes(child.id)}
                              onChange={() => toggleChannel(child.id)}
                            />
                            <button
                              type="button"
                              className="channel-primary"
                              aria-current={selectedChannelIds[0] === child.id ? "true" : "false"}
                              onClick={() => {
                                const rest = selectedChannelIds.filter(id => id !== child.id);
                                setSelectedChannelIds([child.id, ...rest]);
                                setInspectorContext("data");
                              }}
                            >
                              {child.label}
                            </button>
                            {child.meta ? <small className="muted">{child.meta}</small> : null}
                          </label>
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
