const STATUS_LABEL = {
  queued: "排队中", running: "执行中", cancelling: "取消中", retry_wait: "等待重试",
  succeeded: "已成功", failed: "失败", cancelled: "已取消",
};
const TYPE_LABEL = {
  "analysis.statistics": "统计", "analysis.fft": "FFT", "analysis.compare": "对比",
  "artifact.create_report": "报告",
};

function formatTaskStamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

export function mountTaskCenter({request, getToken}) {
  const $ = id => document.getElementById(id);
  const seen = new Set();
  let open = false, items = [], busy = false, streamAbort = null, lastSeq = 0, reconnectTimer = null;

  function text(id, value) { $(id).textContent = value; }
  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function badgeCount() {
    return items.filter(item => ["queued", "running", "cancelling", "retry_wait"].includes(item.status)).length;
  }

  function renderBadge() {
    const count = badgeCount();
    const badge = $("task-badge");
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }

  function renderList() {
    const body = $("task-list");
    if (!items.length) {
      body.replaceChildren(node("div", "暂无后台任务", "task-empty"));
      renderBadge();
      return;
    }
    body.replaceChildren(...items.map(task => {
      const card = node("div", undefined, "task-card");
      const top = node("div", undefined, "task-card-top");
      const title = node("div");
      title.append(
        node("strong", TYPE_LABEL[task.task_type] || task.task_type),
        node("small", task.created_at
          ? `任务 · ${formatTaskStamp(task.created_at)}`
          : `任务 ${task.task_id.slice(0, 8)}`),
      );
      top.append(title, node("span", STATUS_LABEL[task.status] || task.status, "task-status"));
      card.append(top);
      if (task.error) card.append(node("div", `${task.error.code}: ${task.error.message}`, "task-error"));
      const actions = node("div", undefined, "task-actions");
      if (task.supports_cancel && ["queued", "running", "retry_wait"].includes(task.status)) {
        const cancel = node("button", task.cancel_requested ? "取消请求已提交" : "取消");
        cancel.disabled = busy || task.cancel_requested;
        cancel.onclick = () => command(() => cancelTask(task.task_id));
        actions.append(cancel);
      }
      if (task.artifact_id && task.status === "succeeded") {
        const openArtifact = node("button", "打开产物");
        openArtifact.onclick = () => { location.href = `/workbench/`; };
        actions.append(openArtifact);
      }
      if (actions.childNodes.length) card.append(actions);
      return card;
    }));
    renderBadge();
  }

  async function command(operation) {
    if (busy) return;
    busy = true;
    try { await operation(); }
    catch (error) { text("task-notice", error.message); }
    finally { busy = false; renderList(); }
  }

  async function refresh() {
    const page = await request("/api/v1/tasks?limit=50");
    items = page.items || [];
    renderList();
  }

  async function cancelTask(taskId) {
    text("task-notice", "取消请求已提交，等待确认");
    const updated = await request(`/api/v1/tasks/${taskId}/cancel`, {method: "POST", input: {}});
    const index = items.findIndex(item => item.task_id === taskId);
    if (index >= 0) items[index] = updated;
    else items.unshift(updated);
    renderList();
  }

  async function applyEvent(event) {
    if (!event || seen.has(event.event_id)) return;
    seen.add(event.event_id);
    if (seen.size > 2000) {
      const drop = [...seen].slice(0, 500);
      for (const id of drop) seen.delete(id);
    }
    if (typeof event.seq === "number") lastSeq = Math.max(lastSeq, event.seq);
    const taskId = event.payload?.task_id || (event.aggregate_ref?.type === "task" ? event.aggregate_ref.id : null);
    if (!taskId) {
      await refresh();
      return;
    }
    const task = await request(`/api/v1/tasks/${taskId}`);
    const index = items.findIndex(item => item.task_id === taskId);
    if (index >= 0) items[index] = task;
    else items.unshift(task);
    items.sort((a, b) => (a.created_at === b.created_at
      ? b.task_id.localeCompare(a.task_id)
      : b.created_at.localeCompare(a.created_at)));
    renderList();
  }

  function parseFrames(buffer) {
    const parts = buffer.split("\n\n");
    const rest = parts.pop();
    for (const chunk of parts) {
      let id = null, type = "message", data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("id:")) id = line.slice(3).trim();
        else if (line.startsWith("event:")) type = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const event = JSON.parse(data);
      if (id && event.seq == null) event.seq = Number(id);
      event.event_type = event.event_type || type;
      applyEvent(event).catch(error => text("task-notice", error.message));
    }
    return rest;
  }

  async function connectStream() {
    if (streamAbort) streamAbort.abort();
    streamAbort = new AbortController();
    try {
      const ticket = await request("/api/v1/events/tickets", {
        method: "POST", input: {},
      });
      const headers = {
        Authorization: `Bearer ${getToken()}`,
        Accept: "text/event-stream",
        "X-Event-Ticket": ticket.ticket,
      };
      if (lastSeq > 0) headers["Last-Event-ID"] = String(lastSeq);
      const response = await fetch("/api/v1/events/stream", {
        headers, signal: streamAbort.signal,
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        const code = problem?.error?.code;
        if (code === "EVENT_CURSOR_EXPIRED") {
          lastSeq = 0;
          await refresh();
        }
        throw new Error(problem?.error?.message || "SSE 连接失败");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        buffer = parseFrames(buffer + decoder.decode(value, {stream: true}));
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      text("task-notice", error.message);
    }
    if (!streamAbort.signal.aborted) {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => connectStream().catch(() => {}), 1000);
    }
  }

  function setOpen(next) {
    open = next;
    $("task-drawer").dataset.open = open ? "true" : "false";
    $("task-center-toggle").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) refresh().catch(error => text("task-notice", error.message));
  }

  $("task-center-toggle").onclick = () => setOpen(!open);
  $("task-drawer-close").onclick = () => setOpen(false);
  $("task-drawer-backdrop").onclick = () => setOpen(false);
  addEventListener("pagehide", () => {
    if (streamAbort) streamAbort.abort();
    clearTimeout(reconnectTimer);
  });
  addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh().catch(() => {});
  });

  refresh().then(() => connectStream()).catch(error => text("task-notice", error.message));
  return {refresh, applyEvent};
}
