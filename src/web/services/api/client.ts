/** Thin REST client for the local Python service. */

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let authToken = "";

/** Published pages are not the loopback Python service. */
export function isPublishedPreview(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]";
}

export function setAuthToken(token: string): void {
  authToken = token;
}

export function getAuthToken(): string {
  return authToken;
}

export async function apiRequest<T>(
  path: string,
  options: {method?: string; body?: unknown; headers?: Record<string, string>} = {},
): Promise<T> {
  if (isPublishedPreview()) {
    throw new ApiError("网上查看页不能导入或运行分析", 403);
  }
  const headers: Record<string, string> = {...options.headers};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({} as {error?: {message?: string}}));
    throw new ApiError(problem.error?.message || `请求失败 (${response.status})`, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function exchangeBootstrap(): Promise<string> {
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap = meta?.getAttribute("content") || "";
  if (!bootstrap || bootstrap === "BOOTSTRAP_TOKEN") {
    throw new Error("缺少 bootstrap token");
  }
  const session = await apiRequest<{token: string}>("/api/v1/session/exchange", {
    method: "POST",
    body: {bootstrap_token: bootstrap},
  });
  setAuthToken(session.token);
  return session.token;
}

export async function waitForTask(taskId: string, timeoutMs = 60000): Promise<Record<string, unknown>> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const task = await apiRequest<Record<string, unknown>>(`/api/v1/tasks/${taskId}`);
    const status = String(task.status || "");
    if (status === "succeeded" || status === "failed" || status === "cancelled") return task;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error("任务未在时限内完成");
}

export async function runAcceptedTask(path: string, body: unknown): Promise<Record<string, unknown>> {
  const accepted = await apiRequest<{task_id: string}>(path, {
    method: "POST",
    body,
    headers: {"Idempotency-Key": crypto.randomUUID()},
  });
  const task = await waitForTask(accepted.task_id);
  if (task.status !== "succeeded") {
    const error = task.error as {code?: string; message?: string} | undefined;
    const code = error?.code ? `${error.code}: ` : "";
    throw new Error(`${code}${error?.message || "任务失败"}`);
  }
  return task;
}
