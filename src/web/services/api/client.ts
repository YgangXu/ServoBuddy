/** Thin REST client for the local Python service. */

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let authToken = "";

/** Static hosts that serve the built page without the Python server. */
export function isPublishedPreview(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost" || host === "[::1]") return false;
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap = meta?.getAttribute("content") || "";
  // Render and any real server replace this placeholder before the page is sent.
  return !bootstrap || bootstrap === "BOOTSTRAP_TOKEN";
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
    const {browserApi} = await import("@/browser/session");
    return browserApi(path, options) as Promise<T>;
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

function requestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function runAcceptedTask(path: string, body: unknown): Promise<Record<string, unknown>> {
  const accepted = await apiRequest<{task_id: string}>(path, {
    method: "POST",
    body,
    headers: {"Idempotency-Key": requestId()},
  });
  const task = await waitForTask(accepted.task_id);
  if (task.status !== "succeeded") {
    const error = task.error as {code?: string; message?: string} | undefined;
    const code = error?.code ? `${error.code}: ` : "";
    throw new Error(`${code}${error?.message || "任务失败"}`);
  }
  return task;
}
