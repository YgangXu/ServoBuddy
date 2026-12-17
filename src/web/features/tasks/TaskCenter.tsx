/** React Task Center drawer — ports classic SSE task list into /workbench/. */

import {useCallback, useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {
  cancelTask,
  createEventTicket,
  getTask,
  listTasks,
  openEventStream,
  type DomainEvent,
  type TaskRecord,
} from "@/services/api/tasks";

const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  cancelling: "取消中",
  retry_wait: "等待重试",
  succeeded: "已成功",
  failed: "失败",
  cancelled: "已取消",
};

const TYPE_LABEL: Record<string, string> = {
  "analysis.statistics": "统计",
  "analysis.fft": "FFT",
  "analysis.stft": "STFT",
  "analysis.compare": "对比",
  "analysis.correlation": "相关",
  "analysis.transient": "瞬态",
  "analysis.workflow": "工作流",
  "artifact.create_report": "报告",
  "dataset.import": "导入",
  "dataset.export": "导出",
};

const ACTIVE = new Set(["queued", "running", "cancelling", "retry_wait"]);
const CANCELLABLE = new Set(["queued", "running", "retry_wait"]);

function formatTaskStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(part => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

function sortTasks(items: TaskRecord[]): TaskRecord[] {
  return [...items].sort((a, b) => {
    const aCreated = a.created_at || "";
    const bCreated = b.created_at || "";
    if (aCreated === bCreated) return b.task_id.localeCompare(a.task_id);
    return bCreated.localeCompare(aCreated);
  });
}

function upsertTask(items: TaskRecord[], task: TaskRecord): TaskRecord[] {
  const index = items.findIndex(item => item.task_id === task.task_id);
  if (index >= 0) {
    const next = items.slice();
    next[index] = task;
    return sortTasks(next);
  }
  return sortTasks([task, ...items]);
}

function parseSseFrames(buffer: string): {events: DomainEvent[]; rest: string} {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: DomainEvent[] = [];
  for (const chunk of parts) {
    let id: string | null = null;
    let type = "message";
    let data = "";
    for (const line of chunk.split("\n")) {
      if (line.startsWith("id:")) id = line.slice(3).trim();
      else if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) continue;
    try {
      const event = JSON.parse(data) as DomainEvent;
      if (id && event.seq == null) event.seq = Number(id);
      event.event_type = event.event_type || type;
      events.push(event);
    } catch {
      // ignore malformed frames
    }
  }
  return {events, rest};
}

export function TaskCenter() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<TaskRecord[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const seenRef = useRef(new Set<string>());
  const lastSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    const page = await listTasks(50);
    setItems(page.items || []);
  }, []);

  const applyEvent = useCallback(async (event: DomainEvent) => {
    if (!event?.event_id || seenRef.current.has(event.event_id)) return;
    seenRef.current.add(event.event_id);
    if (seenRef.current.size > 2000) {
      const drop = [...seenRef.current].slice(0, 500);
      for (const id of drop) seenRef.current.delete(id);
    }
    if (typeof event.seq === "number") {
      lastSeqRef.current = Math.max(lastSeqRef.current, event.seq);
    }
    const taskId =
      event.payload?.task_id
      || (event.aggregate_ref?.type === "task" ? event.aggregate_ref.id : undefined);
    if (!taskId) {
      await refresh();
      return;
    }
    const task = await getTask(taskId);
    setItems(prev => upsertTask(prev, task));
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    let streamAbort: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled) return;
      streamAbort?.abort();
      streamAbort = new AbortController();
      try {
        const ticket = await createEventTicket();
        const response = await openEventStream(ticket.ticket, {
          lastSeq: lastSeqRef.current,
          signal: streamAbort.signal,
        });
        if (!response.ok) {
          const problem = await response.json().catch(() => null) as {
            error?: {code?: string; message?: string};
          } | null;
          if (problem?.error?.code === "EVENT_CURSOR_EXPIRED") {
            lastSeqRef.current = 0;
            await refresh();
          }
          throw new Error(problem?.error?.message || "SSE 连接失败");
        }
        const reader = response.body?.getReader();
        if (!reader) throw new Error("SSE 不可用");
        const decoder = new TextDecoder();
        let buffer = "";
        while (!cancelled) {
          const {value, done} = await reader.read();
          if (done) break;
          const parsed = parseSseFrames(buffer + decoder.decode(value, {stream: true}));
          buffer = parsed.rest;
          for (const event of parsed.events) {
            applyEvent(event).catch(error => {
              setNotice(error instanceof Error ? error.message : String(error));
            });
          }
        }
      } catch (error) {
        if ((error as {name?: string})?.name === "AbortError" || cancelled) return;
        setNotice(error instanceof Error ? error.message : String(error));
      }
      if (!cancelled && !streamAbort.signal.aborted) {
        reconnectTimer = setTimeout(() => {
          void connect();
        }, 1000);
      }
    };

    refresh()
      .then(() => connect())
      .catch(error => setNotice(error instanceof Error ? error.message : String(error)));

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        refresh().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      streamAbort?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [applyEvent, refresh]);

  useEffect(() => {
    if (!open) return;
    refresh().catch(error => setNotice(error instanceof Error ? error.message : String(error)));
  }, [open, refresh]);

  const badgeCount = items.filter(item => ACTIVE.has(item.status)).length;

  const onCancel = async (taskId: string) => {
    if (busy) return;
    setBusy(true);
    setNotice("取消请求已提交，等待确认");
    try {
      const updated = await cancelTask(taskId);
      setItems(prev => upsertTask(prev, updated));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const drawer = (
    <div
      id="task-drawer"
      className="task-drawer"
      data-open={open ? "true" : "false"}
    >
      <div
        className="task-drawer-backdrop"
        onClick={() => setOpen(false)}
        aria-hidden="true"
      />
      <aside className="task-panel" role="dialog" aria-labelledby="task-panel-title">
        <div className="task-panel-head">
          <h2 id="task-panel-title">任务中心</h2>
          <button type="button" onClick={() => setOpen(false)}>关闭</button>
        </div>
        <div className="task-panel-body" id="task-list">
          {!items.length ? (
            <div className="task-empty">暂无后台任务</div>
          ) : (
            items.map(task => {
              const canCancel = Boolean(
                task.supports_cancel && CANCELLABLE.has(task.status),
              );
              const showArtifact = Boolean(task.artifact_id && task.status === "succeeded");
              return (
                <div key={task.task_id} className="task-card">
                  <div className="task-card-top">
                    <div>
                      <strong>{TYPE_LABEL[task.task_type] || task.task_type}</strong>
                      <small>
                        {task.created_at
                          ? `任务 · ${formatTaskStamp(task.created_at)}`
                          : `任务 ${task.task_id.slice(0, 8)}`}
                      </small>
                    </div>
                    <span className="task-status">
                      {STATUS_LABEL[task.status] || task.status}
                    </span>
                  </div>
                  {task.error ? (
                    <div className="task-error">
                      {task.error.code}: {task.error.message}
                    </div>
                  ) : null}
                  {canCancel || showArtifact ? (
                    <div className="task-actions">
                      {canCancel ? (
                        <button
                          type="button"
                          disabled={busy || task.cancel_requested}
                          onClick={() => void onCancel(task.task_id)}
                        >
                          {task.cancel_requested ? "取消请求已提交" : "取消"}
                        </button>
                      ) : null}
                      {showArtifact ? (
                        <button
                          type="button"
                          onClick={() => {
                            window.location.href = "/workbench/";
                          }}
                        >
                          打开产物
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
        <p className="task-notice" aria-live="polite">{notice}</p>
      </aside>
    </div>
  );

  return (
    <>
      <div className="task-entry">
        <button
          id="task-center-toggle"
          type="button"
          aria-expanded={open}
          aria-controls="task-drawer"
          onClick={() => setOpen(value => !value)}
        >
          任务中心
        </button>
        <span className="task-badge" hidden={badgeCount === 0}>
          {badgeCount}
        </span>
      </div>
      {createPortal(drawer, document.body)}
    </>
  );
}
