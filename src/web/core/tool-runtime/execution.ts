/**
 * Unified tool execution entry.
 * - server/worker: builds the authorized request body; I/O stays in application services.
 * - client: runs a registered local executor and returns a ToolRunRecord.
 */

import {getTool, type ToolDefinition} from "./registry";
import {validateClient, type ValidationContext} from "./schema";
import {formatToolError, toolError, type ToolError} from "./errors";
import {
  completeRunRecord,
  startRunRecord,
  type ToolRunRecord,
} from "./runRecord";
import {runClientExecutor} from "./clientExecutors";

export interface ExecuteToolInput {
  toolId: string;
  values: Record<string, unknown>;
  context?: ValidationContext;
  /** Optional pre-resolved tool (avoids registry lookup). */
  tool?: ToolDefinition;
}

export interface ExecuteToolSuccess {
  ok: true;
  tool: ToolDefinition;
  /** Payload for POST /analysis-runs (server) or executor input (client). */
  request: Record<string, unknown>;
  record: ToolRunRecord;
}

export interface ExecuteToolFailure {
  ok: false;
  error: ToolError;
  record?: ToolRunRecord;
}

export type ExecuteToolResult = ExecuteToolSuccess | ExecuteToolFailure;

/**
 * Validate + dispatch one tool invocation.
 * Server tools do not perform network I/O here — callers pass `request` to createAnalysisRun.
 */
export async function executeTool(input: ExecuteToolInput): Promise<ExecuteToolResult> {
  const tool = input.tool || getTool(input.toolId);
  if (!tool) {
    return {
      ok: false,
      error: toolError("TOOL_NOT_FOUND", `未注册工具：${input.toolId}`, {toolId: input.toolId}),
    };
  }

  const errors = validateClient(tool.parametersSchema, input.values, input.context);
  if (errors.length) {
    return {
      ok: false,
      error: toolError("TOOL_VALIDATION", errors[0], {
        toolId: tool.id,
        fields: errors.map(message => ({key: "*", message})),
      }),
    };
  }

  let request: Record<string, unknown>;
  try {
    request = tool.buildRequest(input.values);
  } catch (cause) {
    return {
      ok: false,
      error: toolError("TOOL_VALIDATION", formatToolError(cause), {toolId: tool.id, cause}),
    };
  }

  const record = startRunRecord({
    toolId: tool.id,
    toolVersion: tool.version,
    executionMode: tool.execution.mode,
    inputSnapshot: {...input.values},
  });

  if (tool.execution.mode === "server" || tool.execution.mode === "worker") {
    return {
      ok: true,
      tool,
      request,
      record: completeRunRecord(record, {
        status: "succeeded",
        result: {phase: "request_ready", handler: tool.execution.handler},
      }),
    };
  }

  if (tool.execution.mode === "client") {
    try {
      const result = await runClientExecutor(tool.execution.handler, request);
      return {
        ok: true,
        tool,
        request,
        record: completeRunRecord(record, {
          status: "succeeded",
          algorithmVersion: typeof result.algorithmVersion === "string"
            ? result.algorithmVersion
            : tool.version,
          result,
          resultReference: typeof result.resultReference === "string"
            ? result.resultReference
            : record.runId,
        }),
      };
    } catch (cause) {
      const error = toolError("TOOL_EXECUTION", formatToolError(cause), {
        toolId: tool.id,
        runId: record.runId,
        cause,
      });
      return {
        ok: false,
        error,
        record: completeRunRecord(record, {status: "failed", error}),
      };
    }
  }

  return {
    ok: false,
    error: toolError("TOOL_UNSUPPORTED_MODE", `不支持的执行模式`, {toolId: tool.id}),
    record: completeRunRecord(record, {
      status: "failed",
      error: toolError("TOOL_UNSUPPORTED_MODE", `不支持的执行模式`, {toolId: tool.id}),
    }),
  };
}
