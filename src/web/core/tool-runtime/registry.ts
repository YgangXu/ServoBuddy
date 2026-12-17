/** Tool Registry — single extension point for analysis and engineering tools. */

import type {PresentationMode, ToolCategory} from "@/shared/types/analysis";
import type {ParameterSchema} from "./schema";
import type {PresentationPolicy} from "./presentation";
import {ANALYSIS_TOOLS} from "./catalog";
import {ENGINEERING_TOOLS} from "./engineeringCatalog";
import {SPEC_TOOLS} from "./specCatalog";
import "./clientExecutors";

/** Where the tool body runs. Server tools keep using /analysis-runs. */
export type ToolExecutionMode = "client" | "server" | "worker";

export interface ToolExecution {
  mode: ToolExecutionMode;
  /**
   * server → backend analysis tool name (statistics/fft/…)
   * client → local executor id (engineering.pid_gains, …)
   * worker → reserved for async job adapters
   */
  handler: string;
}

export interface ToolCapabilities {
  /** Needs a Dataset channel selection before run. */
  requiresChannel?: boolean;
  /** Needs two channels (Ctrl/⌘). */
  requiresSecondChannel?: boolean;
  /** Creates a Derived Dataset asset. */
  createsDerivedSignal?: boolean;
  /** Results are scalar/table only (no chart group). */
  metricsOnly?: boolean;
}

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategory;
  version: string;
  description?: string;
  /** Subheading inside a category menu. */
  group?: string;
  /** Planned tools stay visible and cannot run. */
  availability?: "ready" | "planned";
  /** False hides a legacy tool from the category menu. */
  menu?: boolean;
  favorite?: boolean;
  aliases?: string[];
  input: {
    resource:
      | "uniform_time_signal"
      | "two_uniform_time_signals"
      | "none";
    domains: Array<"time" | "frequency" | "time_frequency" | "scalar">;
  };
  parametersSchema: ParameterSchema;
  /** Soft output kinds — mirrors master-doc presentation contract. */
  outputs: string[];
  presentation: PresentationPolicy;
  execution: ToolExecution;
  capabilities?: ToolCapabilities;
  /**
   * @deprecated Prefer execution.handler when mode==="server".
   * Kept for existing call sites during migration.
   */
  backendTool?: string;
  /** Optional transform operation when backendTool === "transform". */
  operation?: string;
  /** Map form values → request / executor payload (no I/O). */
  buildRequest: (values: Record<string, unknown>) => Record<string, unknown>;
}

const registry = new Map<string, ToolDefinition>();

export function registerTool(tool: ToolDefinition): void {
  if (registry.has(tool.id)) {
    throw new Error(`Tool already registered: ${tool.id}`);
  }
  // Normalize legacy backendTool into execution when omitted.
  if (!tool.execution && tool.backendTool) {
    tool = {
      ...tool,
      execution: {mode: "server", handler: tool.backendTool},
    };
  }
  if (!tool.backendTool && tool.execution?.mode === "server") {
    tool = {...tool, backendTool: tool.execution.handler};
  }
  registry.set(tool.id, tool);
}

export function getTool(id: string): ToolDefinition | undefined {
  return registry.get(id);
}

export function listTools(): ToolDefinition[] {
  return [...registry.values()];
}

export function toolsByCategory(category: string): ToolDefinition[] {
  return listTools().filter(tool => tool.category === category);
}

export function searchTools(query: string): ToolDefinition[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return listTools();
  return listTools().filter(tool => {
    const haystack = [
      tool.id,
      tool.name,
      tool.category,
      tool.description || "",
      ...(tool.aliases || []),
      ...(tool.outputs || []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function favoriteTools(): ToolDefinition[] {
  return listTools().filter(tool => tool.favorite);
}

export function catalogFavoriteIds(): string[] {
  return listTools().filter(tool => tool.favorite).map(tool => tool.id);
}

/** Merge catalog defaults with user starred / unstarred overrides. */
export function resolveFavoriteIds(
  catalogIds: string[],
  starred: string[],
  unstarred: string[],
): string[] {
  const denied = new Set(unstarred);
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of [...catalogIds, ...starred]) {
    if (denied.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  return ordered;
}

export function pushRecentToolId(recent: string[], toolId: string, limit = 6): string[] {
  const next = [toolId, ...recent.filter(id => id !== toolId)];
  return next.slice(0, Math.max(1, limit));
}

export function toolsByIds(ids: string[]): ToolDefinition[] {
  return ids.map(id => registry.get(id)).filter((tool): tool is ToolDefinition => Boolean(tool));
}

export function ensureCatalogLoaded(): void {
  if (registry.size > 0) return;
  for (const tool of ANALYSIS_TOOLS) registerTool({...tool, menu: false});
  for (const tool of SPEC_TOOLS) registerTool(tool);
  for (const tool of ENGINEERING_TOOLS) registerTool(tool);
}

/** Test helper — clears registry so catalogs can be reloaded. */
export function resetRegistryForTests(): void {
  registry.clear();
}

export type {PresentationMode, ToolCategory};
