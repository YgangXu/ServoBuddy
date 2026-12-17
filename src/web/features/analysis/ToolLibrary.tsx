import {useEffect, useMemo, useRef, useState} from "react";
import {
  ensureCatalogLoaded,
  getTool,
  toolsByCategory,
  type ToolDefinition,
} from "@/core/tool-runtime/registry";
import type {ToolCategory} from "@/shared/types/analysis";
import {useWorkspaceStore} from "@/core/workspace/store";

const CATEGORIES: Array<{id: ToolCategory; label: string; mark: string}> = [
  {id: "time", label: "时域分析", mark: "∿"},
  {id: "spectral", label: "频域分析", mark: "▣"},
  {id: "signal", label: "信号处理", mark: "⌁"},
  {id: "timefreq", label: "时频分析", mark: "▦"},
  {id: "compare", label: "数据比较", mark: "⇄"},
  {id: "system", label: "系统分析", mark: "⊞"},
  {id: "mechanical", label: "旋转机械", mark: "⟳"},
  {id: "statistics", label: "统计特征", mark: "▥"},
  {id: "math", label: "数学运算", mark: "Σ"},
  {id: "engineering", label: "工程计算", mark: "π"},
];

ensureCatalogLoaded();

function visibleTools(category: ToolCategory): ToolDefinition[] {
  return toolsByCategory(category).filter(tool => tool.menu !== false);
}

function CategoryMenu({
  label,
  mark,
  tools,
  toolId,
  onSelect,
}: {
  label: string;
  mark: string;
  tools: ToolDefinition[];
  toolId: string;
  onSelect: (tool: ToolDefinition) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => {
    const order: string[] = [];
    const buckets = new Map<string, ToolDefinition[]>();
    for (const tool of tools) {
      const group = tool.group || "工具";
      if (!buckets.has(group)) {
        buckets.set(group, []);
        order.push(group);
      }
      buckets.get(group)!.push(tool);
    }
    return order.map(group => ({group, tools: buckets.get(group)!}));
  }, [tools]);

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
    <div className={`tool-menu${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="tool-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(value => !value)}
      >
        <span className="tool-menu-mark" aria-hidden="true">{mark}</span>
        {label}
        <span className="tool-menu-caret" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="tool-menu-panel" role="menu" aria-label={label}>
          <div className="tool-menu-head">
            <strong>{label}</strong>
            <span className="tool-menu-count">{tools.length} 个工具</span>
          </div>
          {groups.map(section => (
            <div key={section.group} className="tool-menu-section">
              <div className="tool-menu-group">
                {section.group}
                <span>{section.tools.length} 项</span>
              </div>
              {section.tools.map(tool => {
                const selected = tool.id === toolId;
                const planned = tool.availability === "planned";
                return (
                  <button
                    key={tool.id}
                    type="button"
                    role="menuitem"
                    className={`tool-menu-entry${selected ? " is-selected" : ""}`}
                    aria-label={tool.name}
                    aria-current={selected ? "true" : undefined}
                    disabled={planned}
                    title={tool.description}
                    onClick={() => {
                      if (planned) return;
                      onSelect(tool);
                      setOpen(false);
                    }}
                  >
                    <span className="tool-menu-glyph" aria-hidden="true">{mark}</span>
                    <span className="tool-menu-copy">
                      <span className="tool-menu-name">{tool.name}</span>
                      {tool.description ? <span className="tool-menu-desc">{tool.description}</span> : null}
                    </span>
                    {selected ? <span className="tool-menu-check" aria-hidden="true">✓</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ToolLibrary({onSelectTool}: {onSelectTool?: () => void}) {
  const toolId = useWorkspaceStore(state => state.toolId);
  const setToolId = useWorkspaceStore(state => state.setToolId);
  const setParameterDraft = useWorkspaceStore(state => state.setParameterDraft);
  const recordRecentTool = useWorkspaceStore(state => state.recordRecentTool);
  const current = toolId ? getTool(toolId) : undefined;
  const currentCategory = CATEGORIES.find(item => item.id === current?.category);

  const categories = useMemo(
    () => CATEGORIES
      .map(category => ({...category, tools: visibleTools(category.id)}))
      .filter(category => category.tools.length),
    [],
  );

  const select = (tool: ToolDefinition) => {
    if (tool.availability === "planned") return;
    onSelectTool?.();
    setToolId(tool.id);
    recordRecentTool(tool.id);
    const defaults: Record<string, unknown> = {};
    for (const field of tool.parametersSchema.fields) {
      if (field.default !== undefined) defaults[field.key] = field.default;
    }
    setParameterDraft(defaults);
  };

  return (
    <div className="tool-library" aria-label="分析工具库">
      <div className="tool-menu-row" role="group" aria-label="工具分类">
        {categories.map(category => (
          <CategoryMenu
            key={category.id}
            label={category.label}
            mark={category.mark}
            tools={category.tools}
            toolId={toolId}
            onSelect={select}
          />
        ))}
        {current && current.menu !== false ? (
          <div className="tool-active-chip" title={current.description}>
            <strong>{current.name}</strong>
            <span>{currentCategory?.label}</span>
            <em>已激活</em>
          </div>
        ) : null}
      </div>
    </div>
  );
}
