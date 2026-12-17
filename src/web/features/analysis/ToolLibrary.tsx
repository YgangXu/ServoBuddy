import {useMemo} from "react";
import {
  ensureCatalogLoaded,
  favoriteTools,
  searchTools,
  toolsByCategory,
  type ToolDefinition,
} from "@/core/tool-runtime/registry";
import type {ToolCategory} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

const CATEGORIES: Array<{id: ToolCategory; label: string}> = [
  {id: "time", label: "时域分析"},
  {id: "spectral", label: "频域分析"},
  {id: "signal", label: "信号处理"},
  {id: "math", label: "数学运算"},
  {id: "compare", label: "数据比较"},
];

ensureCatalogLoaded();

export function ToolLibrary() {
  const toolId = useWorkspaceStore(state => state.toolId);
  const query = useWorkspaceStore(state => state.toolQuery);
  const setToolId = useWorkspaceStore(state => state.setToolId);
  const setToolQuery = useWorkspaceStore(state => state.setToolQuery);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);

  const favorites = useMemo(() => favoriteTools(), []);
  const results = useMemo(() => searchTools(query), [query]);

  const select = (tool: ToolDefinition) => {
    setToolId(tool.id);
    const defaults: Record<string, unknown> = {};
    for (const field of tool.parametersSchema.fields) {
      if (field.default !== undefined) defaults[field.key] = field.default;
    }
    setParameterDraft(defaults);
  };

  return (
    <div className="tool-library" aria-label="分析工具库">
      <div className="tool-library-search">
        <input
          type="search"
          placeholder="搜索工具"
          value={query}
          onChange={event => setToolQuery(event.target.value)}
          aria-label="搜索分析工具"
        />
      </div>
      {!query ? (
        <>
          <section>
            <h3>常用工具</h3>
            <div className="tool-chip-row">
              {favorites.map(tool => (
                <button
                  key={tool.id}
                  type="button"
                  aria-pressed={tool.id === toolId}
                  onClick={() => select(tool)}
                >
                  {tool.name}
                </button>
              ))}
            </div>
          </section>
          {CATEGORIES.map(category => {
            const tools = toolsByCategory(category.id);
            if (!tools.length) return null;
            return (
              <section key={category.id}>
                <h3>{category.label}</h3>
                <div className="tool-chip-row">
                  {tools.map(tool => (
                    <button
                      key={tool.id}
                      type="button"
                      aria-pressed={tool.id === toolId}
                      onClick={() => select(tool)}
                    >
                      {tool.name}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </>
      ) : (
        <section>
          <h3>搜索结果</h3>
          <div className="tool-chip-row">
            {results.map(tool => (
              <button
                key={tool.id}
                type="button"
                aria-pressed={tool.id === toolId}
                onClick={() => select(tool)}
              >
                {tool.name}
              </button>
            ))}
            {!results.length ? <span className="muted">无匹配工具</span> : null}
          </div>
        </section>
      )}
    </div>
  );
}
