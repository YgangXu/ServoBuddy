/** Task Center API helpers — list/get/cancel + SSE ticket. */

import {apiRequest, getAuthToken} from "./client";

export type TaskStatus =
  | "queued"
  | "running"
  | "cancelling"
  | "retry_wait"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface TaskError {
  code?: string;
  message?: string;
  category?: string;
  correlation_id?: string;
}

export interface TaskRecord {
  task_id: string;
  task_type: string;
  status: TaskStatus | string;
  created_at?: string;
  finished_at?: string | null;
  artifact_id?: string | null;
  analysis_run_id?: string | null;
  supports_cancel?: boolean;
  cancel_requested?: boolean;
  error?: TaskError | null;
}

export interface TaskListPage {
  items: TaskRecord[];
  next_cursor?: string | null;
}

export interface EventTicket {
  ticket: string;
}

export interface DomainEvent {
  event_id: string;
  event_type?: string;
  seq?: number;
  payload?: {task_id?: string; [key: string]: unknown};
  aggregate_ref?: {type?: string; id?: string};
}

export async function listTasks(limit = 50): Promise<TaskListPage> {
  return apiRequest<TaskListPage>(`/api/v1/tasks?limit=${limit}`);
}

export async function getTask(taskId: string): Promise<TaskRecord> {
  return apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}`);
}

export async function cancelTask(taskId: string): Promise<TaskRecord> {
  return apiRequest<TaskRecord>(`/api/v1/tasks/${taskId}/cancel`, {
    method: "POST",
    body: {},
  });
}

export async function createEventTicket(projectId?: string): Promise<EventTicket> {
  return apiRequest<EventTicket>("/api/v1/events/tickets", {
    method: "POST",
    body: projectId ? {project_id: projectId} : {},
  });
}

/** Open the authenticated SSE stream; caller owns abort + reconnect. */
export async function openEventStream(
  ticket: string,
  options: {lastSeq?: number; signal?: AbortSignal} = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getAuthToken()}`,
    Accept: "text/event-stream",
    "X-Event-Ticket": ticket,
  };
  if (options.lastSeq && options.lastSeq > 0) {
    headers["Last-Event-ID"] = String(options.lastSeq);
  }
  return fetch("/api/v1/events/stream", {
    headers,
    signal: options.signal,
  });
}
