/**
 * The published page has no Python process. This tab keeps the same
 * Simulator formulas and a 2048-sample display window.
 */

const SOURCE_ID = "e8a4e16e-3fe2-5655-919a-df91d3938123";
const CHANNELS = [
  {id: "4b7f281a-1274-566b-bdd2-0d62aa870fb5", name: "speed", unit: "rad/s"},
  {id: "82dd4f7a-cbcc-5eb7-a19e-b56538613514", name: "current", unit: "A"},
] as const;
const WINDOW = 2048;
const POINTS = 128;
const PERIOD_NS = 1_000_000;

let connected = false;
let streaming = false;
let recording = false;
let datasetId: string | null = null;
let streamId = "";
let startedAt = 0;
let origin = 0;
const buffers = new Map<string, unknown>();
const order: string[] = [];

function produced(): number {
  if (!streaming) return origin;
  return origin + Math.max(0, Math.floor(performance.now() - startedAt));
}

function valueAt(index: number, column: number): number {
  const phase = index % 1000;
  return column === 0 ? phase / 4 : -phase / 8;
}

function status() {
  const count = produced();
  return {
    project_id: "browser",
    source_id: SOURCE_ID,
    connected,
    stream_id: streaming ? streamId : null,
    stream: streaming ? "streaming" : "stopped",
    rate_hz: 1000,
    recording: recording ? "recording" : "idle",
    dataset_id: recording ? datasetId : null,
    error: null,
    display: {
      evicted_samples: Math.max(0, count - WINDOW),
      dropped_batches: 0,
    },
  };
}

function frame() {
  const count = produced();
  if (!streaming || count < 1) return null;
  const first = Math.max(0, count - WINDOW);
  const last = count - 1;
  const length = last - first + 1;
  const width = Math.max(1, Math.ceil(length / POINTS));
  const envelopes = CHANNELS.map((channel, column) => {
    const points = [];
    for (let offset = 0; offset < length; offset += width) {
      const end = Math.min(length, offset + width);
      let min = Infinity;
      let max = -Infinity;
      for (let cursor = offset; cursor < end; cursor += 1) {
        const value = valueAt(first + cursor, column);
        if (value < min) min = value;
        if (value > max) max = value;
      }
      points.push({sample_index: first + offset, min, max});
    }
    return {channel_id: channel.id, points};
  });
  const token = `${streamId}-${count}`;
  buffers.set(token, envelopes);
  order.push(token);
  while (order.length > 24) {
    const stale = order.shift();
    if (stale) buffers.delete(stale);
  }
  return {
    stream_id: streamId,
    first_sample_index: first,
    last_sample_index: last,
    time_start_ns: first * PERIOD_NS,
    time_end_ns: last * PERIOD_NS,
    frame_id: count,
    channel_ids: CHANNELS.map(channel => channel.id),
    decimation: {
      method: "min_max_envelope",
      source_samples: length,
      display_points: envelopes[0].points.length,
    },
    values_ref: token,
  };
}

export function browserMonitor(
  method: string,
  pathname: string,
): {handled: true; value: unknown} | {handled: false} {
  if (method === "GET" && pathname === "/api/v1/monitor/status") {
    return {handled: true, value: status()};
  }
  if (method === "GET" && pathname === "/api/v1/probes") {
    return {handled: true, value: {kind: "STLINK", devices: []}};
  }
  if (method === "POST" && pathname.startsWith("/api/v1/probe/")) {
    throw new Error("本机探针写入需要本地服务");
  }
  if (method === "GET" && pathname === "/api/v1/monitor/frame") {
    return {handled: true, value: frame()};
  }
  const buffer = pathname.match(/^\/api\/v1\/monitor\/buffers\/([^/]+)$/);
  if (method === "GET" && buffer) {
    const found = buffers.get(buffer[1]);
    if (!found) throw new Error("显示缓冲已过期");
    return {handled: true, value: found};
  }
  const source = pathname.match(/^\/api\/v1\/datasources\/([^/]+)(?:\/(variables|connect|streams))?$/);
  if (source && source[1] === SOURCE_ID) {
    if (method === "GET" && source[2] === "variables") {
      return {
        handled: true,
        value: CHANNELS.map(channel => ({...channel, source: "Simulator"})),
      };
    }
    if (method === "POST" && source[2] === "connect") {
      connected = true;
      return {handled: true, value: status()};
    }
    if (method === "POST" && source[2] === "streams") {
      if (!connected) throw new Error("请先连接模拟器");
      if (!streaming) {
        streamId = `browser-${Date.now().toString(36)}`;
        startedAt = performance.now();
        streaming = true;
      }
      return {handled: true, value: status()};
    }
  }
  const stop = pathname.match(/^\/api\/v1\/streams\/([^/]+)\/stop$/);
  if (method === "POST" && stop) {
    if (streaming && stop[1] === streamId) {
      origin = produced();
      streaming = false;
      recording = false;
      datasetId = null;
    }
    return {handled: true, value: status()};
  }
  if (method === "POST" && pathname === "/api/v1/projects/browser/datasets") {
    if (!streaming) throw new Error("请先开始数据流");
    if (recording) throw new Error("Recording state conflict");
    recording = true;
    datasetId = `browser-${Date.now().toString(36)}`;
    return {handled: true, value: status()};
  }
  const finish = pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/stop$/);
  if (method === "POST" && finish) {
    if (!recording || finish[1] !== datasetId) throw new Error("Recording unavailable");
    recording = false;
    datasetId = null;
    return {handled: true, value: status()};
  }
  return {handled: false};
}
