/** Unified tool execution error protocol (UI + client executors). */

export type ToolErrorCode =
  | "TOOL_NOT_FOUND"
  | "TOOL_VALIDATION"
  | "TOOL_EXECUTION"
  | "TOOL_UNSUPPORTED_MODE"
  | "TOOL_CANCELLED";

export interface ToolError {
  code: ToolErrorCode;
  message: string;
  /** Tool that failed, when known. */
  toolId?: string;
  /** Field-level validation details. */
  fields?: Array<{key: string; message: string}>;
  /** Opaque run / request correlation. */
  runId?: string;
  cause?: unknown;
}

export function toolError(
  code: ToolErrorCode,
  message: string,
  extra: Partial<Omit<ToolError, "code" | "message">> = {},
): ToolError {
  return {code, message, ...extra};
}

export function formatToolError(error: ToolError | Error | unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as {message: unknown}).message || "未知错误");
    if ("code" in error && typeof (error as ToolError).code === "string") {
      return `${(error as ToolError).code}: ${message}`;
    }
    return message;
  }
  return String(error ?? "未知错误");
}

export function isToolError(value: unknown): value is ToolError {
  return Boolean(
    value
    && typeof value === "object"
    && typeof (value as ToolError).code === "string"
    && typeof (value as ToolError).message === "string",
  );
}
