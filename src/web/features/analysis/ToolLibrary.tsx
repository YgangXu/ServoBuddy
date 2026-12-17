import {useMemo} from "react";
import {
  catalogFavoriteIds,
  ensureCatalogLoaded,
  resolveFavoriteIds,
  searchTools,
  toolsByCategory,
  toolsByIds,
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

function ToolChip({
  tool,
  selected,
  favorite,
  onSelect,
  onToggleFavorite,
}: {
  tool: ToolDefinition;
  selected: boolean;
  favorite: boolean;
  onSelect: () => void;
  onToggleFavorite: () => void;
}) {
  return (
    <span className={`tool-chip${selected ? " is-selected" : ""}${favorite ? " is-favorite" : ""}`}>
      <button
        type="button"
        aria-label={tool.name}
        aria-pressed={selected}
        onClick={onSelect}
      >
        {tool.name}
      </button>
      <button
        type="button"
        className="tool-chip-star"
        aria-label={favorite ? "取消收藏" : "收藏"}
        title={favorite ? `取消收藏 ${tool.name}` : `收藏 ${tool.name}`}
        aria-pressed={favorite}
        onClick={onToggleFavorite}
      >
        {favorite ? "★" : "☆"}
      </button>
    </span>
  );
}

export function ToolLibrary() {
  const toolId = useWorkspaceStore(state => state.toolId);
  const query = useWorkspaceStore(state => state.toolQuery);
  const favoriteToolIds = useWorkspaceStore(state => state.favoriteToolIds);
  const unfavoriteToolIds = useWorkspaceStore(state => state.unfavoriteToolIds);
  const recentToolIds = useWorkspaceStore(state => state.recentToolIds);
  const setToolId = useWorkspaceStore(state => state.setToolId);
  const setToolQuery = useWorkspaceStore(state => state.setToolQuery);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const toggleFavoriteTool = useWorkspaceStore(state => state.toggleFavoriteTool);
  const recordRecentTool = useWorkspaceStore(state => state.recordRecentTool);

  const catalogFavorites = useMemo(() => catalogFavoriteIds(), []);
  const favoriteIds = useMemo(
    () => resolveFavoriteIds(catalogFavorites, favoriteToolIds, unfavoriteToolIds),
    [catalogFavorites, favoriteToolIds, unfavoriteToolIds],
  );
  const favorites = useMemo(() => toolsByIds(favoriteIds), [favoriteIds]);
  const recent = useMemo(() => toolsByIds(recentToolIds), [recentToolIds]);
  const results = useMemo(() => searchTools(query), [query]);
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const select = (tool: ToolDefinition) => {
    setToolId(tool.id);
    recordRecentTool(tool.id);
    const defaults: Record<string, unknown> = {};
    for (const field of tool.parametersSchema.fields) {
      if (field.default !== undefined) defaults[field.key] = field.default;
    }
    setParameterDraft(defaults);
  };

  const renderChip = (tool: ToolDefinition) => (
    <ToolChip
      key={tool.id}
      tool={tool}
      selected={tool.id === toolId}
      favorite={favoriteSet.has(tool.id)}
      onSelect={() => select(tool)}
      onToggleFavorite={() => toggleFavoriteTool(tool.id, Boolean(tool.favorite))}
    />
  );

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
              {favorites.map(renderChip)}
              {!favorites.length ? <span className="muted">点击☆将工具加入常用</span> : null}
            </div>
          </section>
          {recent.length ? (
            <section>
              <h3>最近使用</h3>
              <div className="tool-chip-row">
                {recent.map(renderChip)}
              </div>
            </section>
          ) : null}
          {CATEGORIES.map(category => {
            const tools = toolsByCategory(category.id);
            if (!tools.length) return null;
            return (
              <section key={category.id}>
                <h3>{category.label}</h3>
                <div className="tool-chip-row">
                  {tools.map(renderChip)}
                </div>
              </section>
            );
          })}
        </>
      ) : (
        <section>
          <h3>搜索结果</h3>
          <div className="tool-chip-row">
            {results.map(renderChip)}
            {!results.length ? <span className="muted">无匹配工具</span> : null}
          </div>
        </section>
      )}
    </div>
  );
}
