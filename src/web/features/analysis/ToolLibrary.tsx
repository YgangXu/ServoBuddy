import {useEffect, useMemo, useRef, useState} from "react";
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

function CategoryMenu({
  label,
  tools,
  toolId,
  favoriteSet,
  onSelect,
  onToggleFavorite,
}: {
  label: string;
  tools: ToolDefinition[];
  toolId: string;
  favoriteSet: Set<string>;
  onSelect: (tool: ToolDefinition) => void;
  onToggleFavorite: (tool: ToolDefinition) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedHere = tools.some(tool => tool.id === toolId);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`tool-menu${open ? " is-open" : ""}${selectedHere ? " has-selection" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="tool-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(value => !value)}
      >
        {label}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="tool-menu-panel" role="menu" aria-label={label}>
          {tools.map(tool => {
            const favorite = favoriteSet.has(tool.id);
            const selected = tool.id === toolId;
            return (
              <div
                key={tool.id}
                className={`tool-menu-item${selected ? " is-selected" : ""}`}
                role="none"
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-label={tool.name}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => {
                    onSelect(tool);
                    setOpen(false);
                  }}
                >
                  {tool.name}
                </button>
                <button
                  type="button"
                  className="tool-chip-star"
                  aria-label={favorite ? "取消收藏" : "收藏"}
                  title={favorite ? `取消收藏 ${tool.name}` : `收藏 ${tool.name}`}
                  aria-pressed={favorite}
                  onClick={() => onToggleFavorite(tool)}
                >
                  {favorite ? "★" : "☆"}
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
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
  const recent = useMemo(() => toolsByIds(recentToolIds).slice(0, 6), [recentToolIds]);
  const results = useMemo(() => searchTools(query), [query]);
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const categories = useMemo(
    () => CATEGORIES
      .map(category => ({...category, tools: toolsByCategory(category.id)}))
      .filter(category => category.tools.length),
    [],
  );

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
      <div className="tool-library-bar">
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
          <div className="tool-menu-row" role="group" aria-label="工具分类">
            {categories.map(category => (
              <CategoryMenu
                key={category.id}
                label={category.label}
                tools={category.tools}
                toolId={toolId}
                favoriteSet={favoriteSet}
                onSelect={select}
                onToggleFavorite={tool => toggleFavoriteTool(tool.id, Boolean(tool.favorite))}
              />
            ))}
          </div>
        ) : null}
      </div>

      {query ? (
        <section className="tool-library-section">
          <h3>搜索结果</h3>
          <div className="tool-chip-row">
            {results.map(renderChip)}
            {!results.length ? <span className="muted">无匹配工具</span> : null}
          </div>
        </section>
      ) : (
        <div className="tool-library-rails">
          <section className="tool-library-section" role="region" aria-label="常用工具">
            <h3>常用工具</h3>
            <div className="tool-chip-row">
              {favorites.map(renderChip)}
              {!favorites.length ? <span className="muted">在分类菜单里点☆加入常用</span> : null}
            </div>
          </section>
          {recent.length ? (
            <section className="tool-library-section" role="region" aria-label="最近使用">
              <h3>最近使用</h3>
              <div className="tool-chip-row">
                {recent.map(renderChip)}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
