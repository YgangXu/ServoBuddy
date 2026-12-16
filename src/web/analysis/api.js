/** HTTP client and the single-flight command gate. */

import {state} from "./state.js";
import {notice} from "./util.js";

export async function request(path, {method = "GET", input, binary = false, headers: extra} = {}) {
  const headers = {...extra};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (input) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {method, headers, body: input ? JSON.stringify(input) : undefined});
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error?.message || `请求失败 (${response.status})`);
  }
  return binary ? response.arrayBuffer() : response.json();
}

let setRunnable = () => {};

export function bindRunnable(fn) {
  setRunnable = fn;
}

export async function command(operation) {
  if (state.busy) return;
  state.busy = true;
  setRunnable();
  try {
    notice("");
    await operation();
  } catch (error) {
    notice(error.message);
  } finally {
    state.busy = false;
    setRunnable();
  }
}

export async function waitForTask(taskId) {
  const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    const task = await request(`/api/v1/tasks/${taskId}`);
    if (task.status === "succeeded" || task.status === "failed" || task.status === "cancelled") return task;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error("任务未在时限内完成");
}

export async function runTask(path, body) {
  const accepted = await request(path, {
    method: "POST", input: body, headers: {"Idempotency-Key": crypto.randomUUID()},
  });
  const task = await waitForTask(accepted.task_id);
  if (task.status !== "succeeded") {
    const code = task.error?.code ? `${task.error.code}: ` : "";
    throw new Error(`${code}${task.error?.message || "任务失败"}`);
  }
  return task;
}
