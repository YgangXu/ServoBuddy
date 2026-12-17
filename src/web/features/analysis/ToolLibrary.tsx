import {useEffect, useMemo, useRef, useState} from "react";
import {
  ensureCatalogLoaded,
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

function CategoryMenu({
  label,
  tools,
  toolId,
  onSelect,
}: {
  label: string;
  tools: ToolDefinition[];
  toolId: string;
  onSelect: (tool: ToolDefinition) => void;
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
            const selected = tool.id === toolId;
            return (
              <button
                key={tool.id}
                type="button"
                role="menuitem"
                className={`tool-menu-entry${selected ? " is-selected" : ""}`}
                aria-label={tool.name}
                aria-current={selected ? "true" : undefined}
                onClick={() => {
                  onSelect(tool);
                  setOpen(false);
                }}
              >
                {tool.name}
              </button>
            );
          })}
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

  const categories = useMemo(
    () => CATEGORIES
      .map(category => ({...category, tools: toolsByCategory(category.id)}))
      .filter(category => category.tools.length),
    [],
  );

  const select = (tool: ToolDefinition) => {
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
            tools={category.tools}
            toolId={toolId}
            onSelect={select}
          />
        ))}
      </div>
    </div>
  );
}
