/** Canonical run-record shape reused by server analysis_runs and client tools. */

import type {ToolExecutionMode} from "./registry";
import type {ToolError} from "./errors";

export type ToolRunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface ToolRunRecord {
  runId: string;
  toolId: string;
  toolVersion: string;
  algorithmVersion?: string;
  executionMode: ToolExecutionMode;
  inputSnapshot: Record<string, unknown>;
  startedAt: string;
  completedAt?: string;
  status: ToolRunStatus;
  error?: ToolError;
  /** Opaque reference — analysis artifact id, derived dataset id, or client result blob key. */
  resultReference?: string;
  result?: Record<string, unknown>;
}

export function newRunId(prefix = "run"): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function startRunRecord(input: {
  toolId: string;
  toolVersion: string;
  executionMode: ToolExecutionMode;
  inputSnapshot: Record<string, unknown>;
  algorithmVersion?: string;
  runId?: string;
}): ToolRunRecord {
  return {
    runId: input.runId || newRunId(),
    toolId: input.toolId,
    toolVersion: input.toolVersion,
    algorithmVersion: input.algorithmVersion,
    executionMode: input.executionMode,
    inputSnapshot: input.inputSnapshot,
    startedAt: new Date().toISOString(),
    status: "running",
  };
}

export function completeRunRecord(
  record: ToolRunRecord,
  patch: {
    status: Exclude<ToolRunStatus, "queued" | "running">;
    resultReference?: string;
    result?: Record<string, unknown>;
    error?: ToolError;
    algorithmVersion?: string;
  },
): ToolRunRecord {
  return {
    ...record,
    ...patch,
    completedAt: new Date().toISOString(),
  };
}
