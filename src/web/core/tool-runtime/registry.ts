/** Tool Registry — single extension point for analysis tools. */

import type {PresentationMode, ToolCategory} from "@/shared/types/analysis";
import type {ParameterSchema} from "./schema";
import type {PresentationPolicy} from "./presentation";
import {ANALYSIS_TOOLS} from "./catalog";

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategory;
  version: string;
  description?: string;
  favorite?: boolean;
  aliases?: string[];
  input: {
    resource: "uniform_time_signal" | "two_uniform_time_signals";
    domains: Array<"time" | "frequency" | "time_frequency" | "scalar">;
  };
  parametersSchema: ParameterSchema;
  outputs: string[];
  presentation: PresentationPolicy;
  /** Backend analysis tool name expected by /analysis-runs. */
  backendTool: string;
  /** Optional transform operation when backendTool === "transform". */
  operation?: string;
  buildRequest: (values: Record<string, unknown>) => Record<string, unknown>;
}

const registry = new Map<string, ToolDefinition>();

export function registerTool(tool: ToolDefinition): void {
  if (registry.has(tool.id)) {
    throw new Error(`Tool already registered: ${tool.id}`);
  }
  registry.set(tool.id, tool);
}

export function getTool(id: string): ToolDefinition | undefined {
  return registry.get(id);
}

export function listTools(): ToolDefinition[] {
  return [...registry.values()];
}

export function toolsByCategory(category: ToolCategory): ToolDefinition[] {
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
  for (const tool of ANALYSIS_TOOLS) registerTool(tool);
}

export type {PresentationMode, ToolCategory};
