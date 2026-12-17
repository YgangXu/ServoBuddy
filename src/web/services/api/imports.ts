/** A0 import pipeline client for the React workbench. */

import {apiRequest, runAcceptedTask} from "./client";

export interface ImportSource {
  source_id: string;
  content_sha256: string;
  filename?: string;
}

export interface ImportColumn {
  index: number;
  name: string;
  channel_name?: string;
  unit?: string;
}

export interface ImportProbe {
  adapter_name: string;
  adapter_version: string;
  delimiter?: string;
  sheet_suggestion?: string;
  suggested_columns?: ImportColumn[];
}

export interface ImportChannelMapping {
  column: number;
  name: string;
  unit: string;
  source_unit: string;
}

export interface ImportMapping {
  time_column: number | null;
  time_unit: string;
  channels: ImportChannelMapping[];
  /** column = use time column; declared_rate = synthesize uniform axis from sample_rate_hz */
  time_axis_mode?: "column" | "declared_rate";
  sample_rate_hz?: number;
  /** When column time fails, rebuild from median Δt (explicit rate stored in snapshot). */
  auto_declared_rate?: boolean;
  [key: string]: unknown;
}

export interface ImportValidateReport {
  sample_count: number;
  ok_for_dataset: boolean;
  timebase?: {kind?: string; period_ns?: number; reason?: string; source?: string; rebuilt_from?: string};
  sampling?: string;
  channel_warnings?: Record<string, string[]>;
  quality_counts?: Record<string, Record<string, number>>;
  import_asset?: {reason?: string};
  suggested_sample_rate_hz?: number;
  mapping_override?: Partial<ImportMapping>;
}

function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop()?.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+/, "");
  return base || "import.csv";
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Match backend ImportService 64 MiB raw limit (base64 JSON is larger on the wire). */
const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

export async function registerImportSource(
  projectId: string,
  file: File,
): Promise<ImportSource> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("文件过大：导入上限 64 MiB");
  }
  return apiRequest(`/api/v1/projects/${projectId}/imports/sources`, {
    method: "POST",
    body: {
      filename: safeFilename(file.name),
      content_base64: await fileToBase64(file),
    },
  });
}

export async function probeImportSource(projectId: string, sourceId: string): Promise<{probe: ImportProbe}> {
  return apiRequest(`/api/v1/projects/${projectId}/imports/sources/${sourceId}/probe`, {
    method: "POST",
    body: {},
  });
}

export async function previewImportSource(
  projectId: string,
  sourceId: string,
  mapping?: ImportMapping,
): Promise<{
  mapping: ImportMapping;
  preview_rows: unknown[][];
  grid_preview?: unknown[][];
  columns?: ImportColumn[];
}> {
  return apiRequest(`/api/v1/projects/${projectId}/imports/sources/${sourceId}/preview`, {
    method: "POST",
    body: mapping ? {mapping} : {},
  });
}

export async function mapImportSource(
  projectId: string,
  sourceId: string,
  mapping: ImportMapping,
): Promise<{preview_rows: unknown[][]}> {
  return apiRequest(`/api/v1/projects/${projectId}/imports/sources/${sourceId}/map`, {
    method: "POST",
    body: {mapping},
  });
}

export async function validateImportSource(
  projectId: string,
  sourceId: string,
  mapping: ImportMapping,
): Promise<ImportValidateReport> {
  return apiRequest(`/api/v1/projects/${projectId}/imports/sources/${sourceId}/validate`, {
    method: "POST",
    body: {mapping},
  });
}

export async function commitImportSource(
  projectId: string,
  sourceId: string,
  mapping: ImportMapping,
): Promise<Record<string, unknown>> {
  return runAcceptedTask(
    `/api/v1/projects/${projectId}/imports/sources/${sourceId}/commit`,
    {mapping},
  );
}
