import {Waveform} from "/waveform.js";
import {mountTaskCenter} from "/task-center.js";

const $ = id => document.getElementById(id);
const colors = ["#1765cc", "#c65a19", "#228778", "#8359c2", "#b33465", "#557521"];
let token, server, channels = [], selected = new Map(), frame = null, series = [];
let replay = null, cursor = 0, playing = false, paused = false, generation = 0, cursorRequest = 0;
let lastClock = 0, ended = false, timer, commandBusy = false, sessionReady = false;
const waveform = new Waveform($("waveform"), exactCursor);
const project = () => `/api/v1/projects/${server.project_id}`;
const source = () => `/api/v1/datasources/${server.source_id}`;
const endpoint = id => `/api/v1/datasets/${id}`;

async function api(path, method = "GET", body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {method, headers, body: body ? JSON.stringify(body) : undefined});
  const value = await response.json();
  if (!response.ok) throw new Error(value.error?.message || "请求失败");
  return value;
}

const STREAM_LABEL = {streaming: "采集中", stopped: "已停止"};
const RECORD_LABEL = {idle: "空闲", recording: "录制中", incomplete: "不完整"};
const DATASET_LABEL = {complete: "已完成", incomplete: "不完整", corrupt: "损坏", pending: "待定", recording: "录制中"};
const SOURCE_LABEL = {Simulator: "模拟器", Dataset: "数据集"};

function text(id, value) { $(id).textContent = value; }
function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function color(id) {
  const at = channels.findIndex(channel => channel.id === id);
  return colors[Math.max(0, at) % colors.length];
}
function activeChannels() { return channels.filter(channel => selected.has(channel.id)); }

function renderVariables() {
  const filter = $("search").value.toLowerCase();
  const nodes = channels.filter(c => `${c.name} ${c.unit}`.toLowerCase().includes(filter)).map(c => {
    const row = element("div", undefined, "variable");
    const label = element("div");
    label.append(element("strong", c.name), element("small", `${c.unit} · ${SOURCE_LABEL[c.source] || c.source}`));
    const button = element("button", selected.has(c.id) ? "移除" : "添加");
    button.setAttribute("aria-label", `${button.textContent} ${c.name}`);
    button.onclick = () => {
      if (selected.has(c.id)) selected.delete(c.id);
      else selected.set(c.id, true);
      renderVariables();
      draw();
    };
    row.append(label, button);
    return row;
  });
  $("variables").replaceChildren(...nodes);
}

function draw(original) {
  const visible = series.filter(item => selected.get(item.channel_id)).map(item => ({
    ...item, color: color(item.channel_id),
  }));
  waveform.update(frame, visible);
  $("plot-empty").hidden = Boolean(frame && visible.length);
  $("legend").replaceChildren(...activeChannels().filter(c => selected.get(c.id)).map(c => {
    const label = element("span", c.name);
    const swatch = element("i", undefined, "swatch");
    swatch.style.setProperty("--channel", color(c.id));
    label.prepend(swatch);
    return label;
  }));
  const controls = $("channel-stats");
  const channelKey = activeChannels().map(channel => channel.id).join(",");
  if (controls.dataset.channels !== channelKey) controls.replaceChildren();
  controls.dataset.channels = channelKey;
  for (const channel of activeChannels()) {
    const existing = document.getElementById(`stat-${channel.id}`);
    const card = element("div", undefined, "channel");
    const label = element("label");
    const check = element("input");
    check.type = "checkbox"; check.checked = selected.get(channel.id);
    check.onchange = () => { selected.set(channel.id, check.checked); draw(original); };
    label.append(check, element("span", channel.name));
    const item = series.find(s => s.channel_id === channel.id);
    const valid = item?.points.filter(point => point.min !== null) || [];
    const index = channels.findIndex(c => c.id === channel.id);
    const current = original?.[2]?.[index];
    const stats = existing || element("div", undefined, "stat-row");
    stats.id = `stat-${channel.id}`;
    stats.replaceChildren();
    if (current) stats.append(element("span", `当前 ${current[0].toFixed(2)}`));
    if (valid.length) {
      stats.append(element("span", `最小 ${Math.min(...valid.map(p => p.min)).toFixed(2)}`),
                   element("span", `最大 ${Math.max(...valid.map(p => p.max)).toFixed(2)}`));
    }
    if (!existing) {
      card.append(label, stats);
      controls.append(card);
    }
  }
}

function exactPath(index) {
  return replay ? `${endpoint(replay.dataset_id)}/cursor?index=${index}` :
    `/api/v1/monitor/cursor?index=${index}&stream_id=${frame.stream_id}`;
}
async function exactCursor(index) {
  const request = ++cursorRequest, mode = generation;
  try {
    const value = await api(exactPath(index));
    if (request !== cursorRequest || mode !== generation) return;
    if (!value) { text("cursor", "当前窗口内没有原始样本"); return; }
    text("cursor", `#${value[0]} · ${(value[1] / 1e6).toFixed(3)} ms · ${value[2].map(([v, q], i) =>
      `${channels[i]?.name} ${v.toFixed(3)} ${channels[i]?.unit} (Q${q})`).join(" · ")}`);
  } catch (error) { if (request === cursorRequest) text("cursor", error.message); }
}

function renderStatus() {
  text("source-status", server.connected ? "已连接" : "未连接");
  text("connect", server.connected ? "断开连接" : "连接模拟器");
  text("stream", server.stream === "streaming" ? "停止数据流" : "开始数据流");
  text("stream-state", STREAM_LABEL[server.stream] || server.stream);
  text("rate", `${replay?.rate_hz || server.rate_hz} Hz`);
  text("display-state", replay ? (playing ? "回放中" : "已暂停") : (paused ? "已暂停" : frame ? "实时" : "等待中"));
  text("record-status", RECORD_LABEL[server.recording] || server.recording);
  $("record").replaceChildren(element("span", undefined, "record-dot"),
    document.createTextNode(server.dataset_id ? "停止录制" : "开始录制"));
  $("connect").disabled = commandBusy;
  $("stream").disabled = commandBusy || !server.connected;
  $("record").disabled = commandBusy || server.stream !== "streaming";
  $("pause").disabled = Boolean(replay);
}

async function refreshDatasets() {
  const rows = await api(`${project()}/datasets`);
  $("datasets").replaceChildren(...rows.map(row => {
    const line = element("div", undefined, "dataset");
    const label = element("div", row.label || row.created_at || row.dataset_id.slice(0, 8));
    label.append(element("small", DATASET_LABEL[row.status] || row.status));
    const open = element("button", "打开");
    open.disabled = row.status !== "complete";
    open.onclick = () => command(() => openReplay(row.dataset_id));
    line.append(label, open);
    return line;
  }));
  if (!rows.length) text("datasets", "暂无录制");
}

async function openReplay(id) {
  replay = await api(endpoint(id));
  generation++; cursorRequest++;
  cursor = replay.first; playing = true; lastClock = performance.now();
  channels = replay.channels.map(c => ({id: c.channel_id, name: c.name, unit: c.unit, source: "Dataset"}));
  selected = new Map(channels.map(c => [c.id, true]));
  $("seek").min = replay.first; $("seek").max = replay.end - 1; $("seek").value = cursor;
  $("replay-controls").hidden = false;
  text("play", "暂停回放");
  text("mode", "回放"); $("mode").classList.add("replaying");
  clearFrame();
}

async function liveMode() {
  generation++; cursorRequest++;
  replay = null; playing = false; paused = false;
  channels = await api(`${source()}/variables`);
  selected = new Map(channels.map(c => [c.id, true]));
  $("replay-controls").hidden = true;
  text("pause", "暂停显示");
  text("mode", "实时"); $("mode").classList.remove("replaying");
  clearFrame();
}
function clearFrame() {
  frame = null; series = []; waveform.cursor = null; waveform.fit();
  text("cursor", "点击波形可读取原始样本。");
  renderVariables(); draw();
}

async function command(action) {
  if (commandBusy) return;
  commandBusy = true; renderStatus();
  try { text("notice", ""); await action(); }
  catch (error) { text("notice", error.message); }
  finally { commandBusy = false; renderStatus(); }
}

async function tick() {
  if (ended || !sessionReady) return;
  const request = generation;
  try {
    if (!commandBusy) {
      const status = await api("/api/v1/monitor/status");
      if (!commandBusy) server = status;
      if (server.error) text("notice", server.error);
    }
    if ((!replay && !paused) || replay) {
      if (replay && playing) {
        const now = performance.now();
        cursor = Math.min(replay.end - 1, cursor + (now - lastClock) * replay.rate_hz / 1000 * Number($("speed").value));
        lastClock = now;
        if (cursor >= replay.end - 1) { playing = false; text("play", "开始回放"); }
        $("seek").value = Math.floor(cursor);
      }
      const first = replay ? Math.max(replay.first, Math.floor(cursor) - 511) : null;
      const metadata = await api(replay
        ? `${endpoint(replay.dataset_id)}/display?first=${first}&count=${Math.floor(cursor) - first + 1}`
        : "/api/v1/monitor/frame");
      if (metadata && request === generation && (replay || !paused)) {
        const points = await api(`/api/v1/monitor/buffers/${metadata.values_ref}`);
        if (request === generation && (replay || !paused)) {
          frame = metadata; series = points;
          const original = await api(exactPath(metadata.last_sample_index));
          if (request === generation && (replay || !paused)) {
            draw(original);
            text("frame-info", `样本 ${frame.first_sample_index}–${frame.last_sample_index} · 每通道 ${frame.decimation.display_points} 点`);
            const q = frame.quality_summary;
            text("quality", q.missing_count || q.saturated_count || q.clock_uncertain_count
              ? `缺失 ${q.missing_count} · 饱和 ${q.saturated_count} · 时钟 ${q.clock_uncertain_count}`
              : "无标记样本");
          }
        }
      }
    }
    renderStatus();
  } catch (error) {
    if (request === generation && !ended) text("notice", error.message);
  } finally {
    if (!ended) timer = setTimeout(tick, 100);
  }
}

$("search").oninput = renderVariables;
$("connect").onclick = () => command(async () => {
  server = await api(`${source()}/${server.connected ? "disconnect" : "connect"}`, "POST");
  await refreshDatasets();
});
$("stream").onclick = () => command(async () => {
  if (server.stream === "streaming" && server.dataset_id &&
      !window.confirm("停止数据流并完成当前录制？")) return;
  server = server.stream === "streaming"
    ? await api(`/api/v1/streams/${server.stream_id}/stop`, "POST")
    : await api(`${source()}/streams`, "POST");
  await refreshDatasets();
});
$("record").onclick = () => command(async () => {
  const id = server.dataset_id;
  const previousLabel = server.dataset_label;
  server = await api(id ? `${endpoint(id)}/stop` : `${project()}/datasets`, "POST");
  const label = id
    ? (previousLabel || id.slice(0, 8))
    : (server.dataset_label || server.dataset_id.slice(0, 8));
  text("record-result", id ? `数据集 ${label} 已完成` : `正在录制 ${label}`);
  await refreshDatasets();
});
$("fit").onclick = () => waveform.fit();
$("pause").onclick = () => { paused = !paused; generation++; text("pause", paused ? "恢复显示" : "暂停显示"); renderStatus(); };
$("live").onclick = () => command(liveMode);
$("play").onclick = () => {
  if (!playing && cursor >= replay.end - 1) cursor = replay.first;
  playing = !playing; lastClock = performance.now(); text("play", playing ? "暂停回放" : "开始回放");
};
$("seek").oninput = () => { generation++; cursorRequest++; cursor = Number($("seek").value); lastClock = performance.now(); };
addEventListener("pagehide", () => { ended = true; clearTimeout(timer); waveform.close(); });
addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

async function boot() {
  const meta = document.querySelector('meta[name="servobuddy-bootstrap"]');
  const bootstrap_token = meta.content;
  meta.remove();
  token = (await api("/api/v1/session/exchange", "POST", {bootstrap_token})).token;
  server = await api("/api/v1/monitor/status");
  const projects = await api("/api/v1/projects");
  text("project-name", projects[0].name);
  await liveMode();
  await refreshDatasets();
  text("service-status", "本地服务在线"); $("service-dot").classList.add("online");
  sessionReady = true;
  renderStatus();
  mountTaskCenter({
    getToken: () => token,
    request: async (path, {method = "GET", input} = {}) => api(path, method, input),
  });
  tick();
}
boot().catch(error => text("notice", error.message));
