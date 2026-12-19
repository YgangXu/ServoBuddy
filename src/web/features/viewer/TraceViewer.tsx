import {useEffect, useMemo, useRef, useState} from "react";
import {fetchProbes, fetchTargetName} from "@/features/monitor/api";
import {apiRequest} from "@/services/api/client";
import {ProjectFiles, restoreDraft} from "./ProjectFiles";
import {clampTrace, defaultTrace, type Project, type TraceSettings} from "./project";
import {useViewerKeys} from "./useViewerKeys";
import {ViewerMenu} from "./ViewerMenu";
import {HelpMark} from "./HelpMark";
import {traceAnalogStats, traceDigitalStats} from "./traceStats";
import {traceChannelColor} from "./traceColors";

const TRACE_CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "CH8", "CH9"];
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];
interface TraceStatus {
  state: string;
  error: string;
  indicators: Record<string, number>;
  times: number[];
  channels: {id: number; points: Array<number | null>}[];
  error_times?: number[];
  delayed3_times?: number[];
}

interface ChannelView {
  alias: string;
  domain: "analog" | "digital";
  type: string;
  visible: boolean;
  markers: boolean;
}

function interpret(raw: number | null, view: ChannelView) {
  if (raw == null) return null;
  if (view.domain === "digital") return raw === 0xaa ? 1 : 0;
  const value = raw >>> 0;
  if (view.type === "int8_t") return value << 24 >> 24;
  if (view.type === "uint8_t") return value & 0xff;
  if (view.type === "int16_t") return value << 16 >> 16;
  if (view.type === "uint16_t") return value & 0xffff;
  if (view.type === "int32_t") return value | 0;
  if (view.type === "float") {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setUint32(0, value, true);
    return new DataView(buffer).getFloat32(0, true);
  }
  return value;
}

function rgba(hex: string, alpha: number) {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function xOf(time: number, t0: number, t1: number, width: number) {
  return ((time - t0) / Math.max(1e-9, t1 - t0)) * (width - 16) + 8;
}

function heldSample(visible: {value: number | null; time: number}[], time: number) {
  for (let index = 0; index < visible.length; index++) {
    if (index + 1 >= visible.length) return visible[index];
    if (time >= visible[index].time && time < visible[index + 1].time) return visible[index];
  }
  return visible[0];
}

function TracePlot({times, points, view, color, first, running, viewport, markers, range, trigger, errorTimes, delayedTimes, onMarker, onRange, onSelect, onTrigger}: {
  times: number[]; points: Array<number | null>; view: ChannelView; color: string; first?: boolean; running: boolean; viewport: number;
  markers?: {x0: number; x1: number}; range?: {x0: number; x1: number};
  trigger?: number; errorTimes?: number[]; delayedTimes?: number[];
  onMarker?: (which: "x0" | "x1", time: number) => void;
  onRange?: (which: "x0" | "x1", time: number) => void;
  onSelect?: () => void;
  onTrigger?: (level: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const spanRef = useRef({t0: 0, t1: 1, low: 0, high: 1});
  const dragRef = useRef<{kind: "marker" | "range" | "trigger"; which: "x0" | "x1"} | null>(null);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext("2d");
    if (!node || !context) return;
    context.clearRect(0, 0, node.width, node.height);
    const samples = points.map(raw => interpret(raw, view));
    const visible = samples.map((value, index) => ({value, time: times[index]})).filter(item => item.value != null && item.time != null);
    const digital = view.domain === "digital";
    const empty = visible.length < 2;
    let t0 = empty ? 0 : visible[0].time;
    const t1 = empty ? 1 : visible[visible.length - 1].time;
    if (!empty && running) t0 = t1 - Math.max(1e-9, (t1 - visible[0].time) * viewport / 100);
    const windowed = empty ? [] : visible.filter(item => item.time >= t0);
    const values = windowed.map(item => Number(item.value));
    const low = digital ? -0.25 : empty ? -0.1 : Math.min(...values);
    const high = digital ? 1.25 : empty ? 0.1 : Math.max(...values);
    spanRef.current = {t0, t1, low, high};
    const span = Math.max(1e-9, high - low);
    const yOf = (value: number) => node.height - 8 - ((value - low) / span) * (node.height - 16);
    if (!running && range) {
      const left = xOf(Math.min(range.x0, range.x1), t0, t1, node.width);
      const right = xOf(Math.max(range.x0, range.x1), t0, t1, node.width);
      context.fillStyle = "rgba(38, 245, 230, 0.28)";
      context.fillRect(left, 0, Math.max(1, right - left), node.height);
    }
    context.beginPath();
    context.strokeStyle = color;
    windowed.forEach((item, index) => {
      const x = xOf(item.time, t0, t1, node.width);
      const y = yOf(Number(item.value));
      if (index === 0) context.moveTo(x, y);
      else {
        context.lineTo(x, yOf(Number(windowed[index - 1].value)));
        context.lineTo(x, y);
      }
    });
    if (windowed.length) {
      const last = windowed[windowed.length - 1];
      const baseline = yOf(Math.max(low, Math.min(high, digital ? 0 : low)));
      context.lineTo(xOf(last.time, t0, t1, node.width), baseline);
      context.lineTo(xOf(windowed[0].time, t0, t1, node.width), baseline);
      context.closePath();
      context.fillStyle = rgba(color, 0.25);
      context.fill();
    }
    context.stroke();
    if (empty) {
      const y = yOf(digital ? 0 : 0);
      context.beginPath();
      context.strokeStyle = "#c5d4e4";
      context.moveTo(8, y);
      context.lineTo(node.width - 8, y);
      context.stroke();
    }
    if (first) {
      context.fillStyle = "#52667a";
      context.font = "11px sans-serif";
      for (let i = 0; i <= 4; i++) {
        const time = t0 + (t1 - t0) * i / 4;
        const x = xOf(time, t0, t1, node.width);
        context.textAlign = i === 0 ? "left" : i === 4 ? "right" : "center";
        context.fillText(time.toFixed(5), x, 12);
      }
      context.textAlign = "left";
    }
    if (running && !digital) {
      context.fillStyle = "#52667a";
      context.font = "11px sans-serif";
      context.textAlign = "left";
      context.fillText(high.toPrecision(4), 10, 14);
      context.fillText(low.toPrecision(4), 10, node.height - 10);
    }
    if (trigger != null) {
      const y = yOf(trigger);
      context.beginPath();
      context.strokeStyle = "#e0b000";
      context.moveTo(8, y);
      context.lineTo(node.width - 8, y);
      context.stroke();
    }
    if (!running) {
      const cross = (marks: number[] | undefined, color: string, size: number) => {
        context.strokeStyle = color;
        for (const mark of marks ?? []) {
          if (mark < t0 || mark > t1) continue;
          const x = xOf(mark, t0, t1, node.width);
          const y = yOf(0);
          context.beginPath();
          context.moveTo(x - size, y - size);
          context.lineTo(x + size, y + size);
          context.moveTo(x + size, y - size);
          context.lineTo(x - size, y + size);
          context.stroke();
        }
      };
      cross(errorTimes, "#c00", 5);
      cross(delayedTimes, "#c9a000", 4);
    }
    context.fillStyle = color;
    context.font = "11px sans-serif";
    context.textAlign = "left";
    context.fillText(view.alias, 10, first ? 26 : 14);
    if (!running && view.markers && markers) {
      const draw = (mark: number, label: string, color: string) => {
        const x = xOf(mark, t0, t1, node.width);
        context.beginPath();
        context.strokeStyle = color;
        context.moveTo(x, 0);
        context.lineTo(x, node.height);
        context.stroke();
        context.fillStyle = color;
        context.font = "11px sans-serif";
        context.fillText(label, Math.min(node.width - 72, x + 4), 12);
      };
      draw(markers.x0, `x0 ${markers.x0.toFixed(5)}`, "#e23b3b");
      const dx = markers.x1 - markers.x0;
      draw(markers.x1, `x1 ${markers.x1.toFixed(5)}`, "#00a3ad");
      context.fillStyle = "#00a3ad";
      context.fillText(`x1-x0 ${(dx * 1000).toFixed(5)} ms`, Math.min(node.width - 120, xOf(markers.x1, t0, t1, node.width) + 4), 26);
      context.fillText(`1/dt ${dx === 0 ? "—" : (1 / dx).toFixed(1)} Hz`, Math.min(node.width - 90, xOf(markers.x1, t0, t1, node.width) + 4), 40);
      const held = heldSample(visible, markers.x0);
      if (held?.value != null) {
        context.beginPath();
        context.fillStyle = "#fff";
        context.strokeStyle = color;
        context.arc(xOf(markers.x0, t0, t1, node.width), yOf(Number(held.value)), 3.5, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
  }, [times, points, view, color, first, running, viewport, markers, range, trigger, errorTimes, delayedTimes]);
  function timeAt(clientX: number) {
    const node = canvas.current;
    if (!node) return spanRef.current.t0;
    const box = node.getBoundingClientRect();
    const scale = node.width / Math.max(1, box.width);
    const ratio = Math.max(0, Math.min(1, ((clientX - box.left) * scale - 8) / Math.max(1, node.width - 16)));
    return spanRef.current.t0 + ratio * (spanRef.current.t1 - spanRef.current.t0);
  }
  function nearer(time: number, edges: {x0: number; x1: number}) {
    return Math.abs(time - edges.x0) <= Math.abs(time - edges.x1) ? "x0" : "x1";
  }
  function levelAt(clientY: number) {
    const node = canvas.current;
    if (!node) return spanRef.current.low;
    const box = node.getBoundingClientRect();
    const scale = node.height / Math.max(1, box.height);
    const y = (clientY - box.top) * scale;
    const ratio = Math.max(0, Math.min(1, (node.height - 8 - y) / Math.max(1, node.height - 16)));
    return spanRef.current.low + ratio * (spanRef.current.high - spanRef.current.low);
  }
  return <figure className={first ? "trace-plot is-first" : "trace-plot"} onPointerDown={() => onSelect?.()}>
    <figcaption>{view.alias}</figcaption>
    <canvas ref={canvas} width={900} height={first ? 168 : 140} aria-label={view.alias + " waveform"}
      onPointerDown={event => {
        onSelect?.();
        const time = timeAt(event.clientX);
        const markerGap = !running && view.markers && markers ? Math.min(Math.abs(time - markers.x0), Math.abs(time - markers.x1)) : Infinity;
        const rangeGap = !running && range ? Math.min(Math.abs(time - range.x0), Math.abs(time - range.x1)) : Infinity;
        const node = canvas.current;
        const triggerY = trigger == null || !node ? Infinity : Math.abs(
          ((event.clientY - node.getBoundingClientRect().top) * (node.height / Math.max(1, node.getBoundingClientRect().height)))
          - (node.height - 8 - ((trigger - spanRef.current.low) / Math.max(1e-9, spanRef.current.high - spanRef.current.low)) * (node.height - 16)),
        );
        if (trigger != null && triggerY <= 8) {
          dragRef.current = {kind: "trigger", which: "x0"};
          event.currentTarget.setPointerCapture(event.pointerId);
          onTrigger?.(levelAt(event.clientY));
          return;
        }
        if (running || (markerGap === Infinity && rangeGap === Infinity)) return;
        dragRef.current = markerGap <= rangeGap && markers
          ? {kind: "marker", which: nearer(time, markers)}
          : range ? {kind: "range", which: nearer(time, range)} : null;
        if (!dragRef.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        if (dragRef.current.kind === "marker") onMarker?.(dragRef.current.which, time);
        else onRange?.(dragRef.current.which, time);
      }}
      onPointerMove={event => {
        if (!dragRef.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (dragRef.current.kind === "trigger") {
          onTrigger?.(levelAt(event.clientY));
          return;
        }
        const time = timeAt(event.clientX);
        if (dragRef.current.kind === "marker") onMarker?.(dragRef.current.which, time);
        else onRange?.(dragRef.current.which, time);
      }}
      onPointerUp={() => { dragRef.current = null; }} />
  </figure>;
}

function channelName(index: number) {
  return index < 0 ? "OFF" : TRACE_CHANNELS[index] ?? "OFF";
}

export function TraceViewer() {
  const [session, setSession] = useState(restoreDraft);
  const [epoch, setEpoch] = useState(0);
  return <TraceWorkspace key={epoch} initial={session.project} warning={session.warning} replace={project => {
    setSession({project, warning: ""});
    setEpoch(value => value + 1);
  }} />;
}

function TraceWorkspace({initial, warning, replace}: {initial: Project; warning: string; replace: (project: Project) => void}) {
  const viewer = useViewerKeys();
  const saved = initial.trace ?? defaultTrace();
  const [project, setProject] = useState(initial);
  const [selected, setSelected] = useState(TRACE_CHANNELS[0]);
  const [probe, setProbe] = useState<"STLINK" | "JLINK">(saved.probe);
  const [serial, setSerial] = useState(saved.probeSerial);
  const [devices, setDevices] = useState<string[]>([]);
  const [speed, setSpeed] = useState(saved.swdKHz);
  const [target, setTarget] = useState(saved.targetName);
  const [targetChoices, setTargetChoices] = useState<string[]>([]);
  const [targetQuery, setTargetQuery] = useState("");
  const [core, setCore] = useState(saved.coreKHz);
  const [prescaler, setPrescaler] = useState(saved.prescaler);
  const [trigger, setTrigger] = useState(channelName(saved.triggerChannel));
  const [level, setLevel] = useState(saved.triggerLevel);
  const [reset, setReset] = useState(saved.shouldReset);
  const [maxPoints, setMaxPoints] = useState(saved.maxPoints);
  const [viewport, setViewport] = useState(saved.viewportPercent);
  const [timeout, setTimeoutSeconds] = useState(saved.timeout);
  const [logToFile, setLogToFile] = useState(saved.logToFile);
  const [logDirectory, setLogDirectory] = useState(saved.logDirectory || "logs");
  const [views, setViews] = useState<ChannelView[]>(saved.channels.map(channel => ({
    alias: channel.alias, domain: channel.domain, type: channel.type, visible: channel.visible, markers: false,
  })));
  const [status, setStatus] = useState<TraceStatus | null>(null);
  const [note, setNote] = useState("");
  const [statOn, setStatOn] = useState(false);
  const [selectRange, setSelectRange] = useState(false);
  const [markerTimes, setMarkerTimes] = useState<Record<number, {x0: number; x1: number}>>({});
  const [statRange, setStatRange] = useState<{x0: number; x1: number} | null>(null);
  const [channelColors, setChannelColors] = useState(() => TRACE_CHANNELS.map((_, index) => traceChannelColor(index, initial.fileKind === "cfg")));
  const running = status?.state === "running";
  const locked = running;
  const selectedIndex = TRACE_CHANNELS.indexOf(selected);
  const view = views[selectedIndex];
  const channelSamples = (status?.channels[selectedIndex]?.points ?? []).flatMap((raw, index) => {
    const value = interpret(raw, view);
    const time = status?.times[index];
    return value == null || time == null ? [] : [{time, value}];
  });
  const analogStats = !running && statOn && view.domain === "analog" && channelSamples.length
    ? traceAnalogStats(channelSamples, statRange?.x0 ?? 0, statRange?.x1 ?? 0, selectRange && Boolean(statRange))
    : null;
  const digitalStats = !running && statOn && view.domain === "digital"
    ? traceDigitalStats(channelSamples, statRange?.x0 ?? 0, statRange?.x1 ?? 0, selectRange && Boolean(statRange))
    : null;
  useEffect(() => { if (running) { setStatOn(false); setSelectRange(false); setStatRange(null); } }, [running]);
  useEffect(() => { setStatOn(false); setSelectRange(false); setStatRange(null); }, [selected]);
  useEffect(() => {
    const trace: TraceSettings = clampTrace({
      coreKHz: core, prescaler, triggerChannel: trigger === "OFF" ? -1 : TRACE_CHANNELS.indexOf(trigger),
      triggerLevel: level, shouldReset: reset, maxPoints, viewportPercent: viewport, timeout,
      probe, probeSerial: serial, swdKHz: speed, targetName: target, logToFile, logDirectory,
      channels: views.map(item => ({alias: item.alias, domain: item.domain, type: item.type, visible: item.visible})),
    });
    setProject(current => JSON.stringify(current.trace) === JSON.stringify(trace) ? current : {...current, trace});
  }, [core, prescaler, trigger, level, reset, maxPoints, viewport, timeout, probe, serial, speed, target, logToFile, logDirectory, views]);
  function markerSpan() {
    const times = status?.times ?? [];
    if (times.length < 2) return {x0: 0, x1: 0};
    return {x0: times[Math.floor(times.length * 0.25)], x1: times[Math.floor(times.length * 0.75)]};
  }
  function rangeSpan() {
    const times = status?.times ?? [];
    if (times.length < 2) return {x0: 0, x1: 0};
    const t0 = times[0];
    const t1 = times[times.length - 1];
    return {x0: t0 + (t1 - t0) / 3, x1: t0 + 2 * (t1 - t0) / 3};
  }

  async function refreshDevices(kind: "STLINK" | "JLINK" = probe) {
    try {
      const listed = await fetchProbes(kind);
      setDevices(listed.devices);
      if (listed.devices.length && !listed.devices.includes(serial)) setSerial(listed.devices[0]);
      if (!listed.devices.length) setSerial("");
    } catch {
      setDevices([]);
      setSerial("");
    }
  }
  useEffect(() => { void refreshDevices(probe); }, [probe]);
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    async function tick() {
      try {
        const next = await apiRequest<TraceStatus>("/api/v1/trace/status");
        if (!stopped) setStatus(next);
      } catch { /* The page keeps the last trace frame. */ }
      if (!stopped) timer = window.setTimeout(tick, 100);
    }
    void tick();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, []);

  const indicators = useMemo(() => ([
    ["frames total", status?.indicators.frames_total ?? 0],
    ["sleep cycles", status?.indicators.sleep_cycles ?? 0],
    ["error frames total", status?.indicators.error_frames_total ?? 0],
    ["error frames in view", status?.indicators.error_frames_in_view ?? 0],
    ["delayed timestamp 1", status?.indicators.delayed_timestamp_1 ?? 0],
    ["delayed timestamp 2", status?.indicators.delayed_timestamp_2 ?? 0],
    ["delayed timestamp 3", status?.indicators.delayed_timestamp_3 ?? 0],
    ["delayed timestamp 3 in view", status?.indicators.delayed_timestamp_3_in_view ?? 0],
  ] as const), [status]);

  function patch(index: number, change: Partial<ChannelView>) {
    setViews(current => current.map((item, position) => position === index ? {...item, ...change} : item));
  }

  async function toggle() {
    setNote("");
    try {
      if (running) {
        setStatus(await apiRequest<TraceStatus>("/api/v1/trace/stop", {method: "POST", body: {}}));
        return;
      }
      if (!serial) {
        setNote("No debug probes found!");
        return;
      }
      setStatus(await apiRequest<TraceStatus>("/api/v1/trace/start", {method: "POST", body: {
        probe: {kind: probe, serial, swd_khz: speed, target, mode: "NORMAL"},
        core_khz: core,
        prescaler,
        timeout,
        max_points: maxPoints,
        trigger_channel: trigger === "OFF" ? -1 : TRACE_CHANNELS.indexOf(trigger),
        trigger_level: level,
        should_reset: reset,
        should_log: logToFile,
        log_directory: logDirectory,
        channels: views.map(item => item.visible),
        channel_views: views.map(item => ({domain: item.domain, type: item.type})),
      }}));
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Trace start failed");
    }
  }

  const acquisition = (
    <div className="acq-info acq-mcu">
      <h3>General</h3>
      <label className="trace-field"><span>Max points:</span>
        <input aria-label="Trace Max points" disabled={locked} value={String(maxPoints)}
          onChange={event => setMaxPoints(Math.min(20000, Math.max(100, Number(event.target.value) || 100)))} />
      </label>
      <label className="trace-field"><span>Viewport width [%]:</span>
        <input aria-label="Viewport width" disabled={locked} value={String(viewport)}
          onChange={event => setViewport(Math.min(100, Math.max(1, Number(event.target.value) || 1)))} />
      </label>
      <label className="trace-field"><span>Timeout [s]:</span>
        <input aria-label="Trace timeout" disabled={locked} value={String(timeout)}
          onChange={event => setTimeoutSeconds(Math.min(999999, Math.max(1, Number(event.target.value) || 1)))} />
      </label>
      <h3>Debug Probe</h3>
      <label className="trace-field"><span>Debug probe:</span>
        <select aria-label="Trace debug probe" disabled={locked} value={probe}
          onChange={event => { setProbe(event.target.value as "STLINK" | "JLINK"); setSerial(""); }}>
          <option>STLINK</option><option>JLINK</option>
        </select>
      </label>
      <label className="trace-field"><span>Debug probe S/N:</span>
        <span className="acq-elf">
          <select aria-label="Trace debug probe S/N" disabled={locked} value={serial}
            onChange={event => setSerial(event.target.value)}>
            <option value="">{devices.length ? "" : "No debug probes found!"}</option>
            {devices.map(item => <option key={item}>{item}</option>)}
          </select>
          <button type="button" aria-label="refresh Trace probes" disabled={locked} onClick={() => { void refreshDevices(); }}>@</button>
        </span>
      </label>
      <label className="trace-field"><span>SWD speed [kHz]:</span>
        <input aria-label="Trace SWD speed" disabled={locked} value={String(speed)}
          onChange={event => setSpeed(Number(event.target.value) || 0)} />
      </label>
      {probe === "JLINK" && <label className="trace-field"><span>Target name:</span>
        <span className="acq-elf">
          <input aria-label="Trace target name" disabled={locked} value={target}
            onChange={event => setTarget(event.target.value)} />
          <button type="button" aria-label="read Trace target name" disabled={locked || !serial}
            onClick={() => {
              void fetchTargetName(serial).then(result => {
                const names = result.devices?.length ? result.devices : (result.target ? [result.target] : []);
                if (names.length === 1) setTarget(names[0]);
                else if (names.length > 1) { setTargetQuery(""); setTargetChoices(names); }
                else setNote("Could not read target name");
              }).catch(error => setNote(error instanceof Error ? error.message : "Could not read target name"));
            }}>...</button>
        </span>
      </label>}
      <h3>Logging</h3>
      <label className="trace-field"><span>Log to file:</span>
        <input aria-label="Trace log to file" type="checkbox" disabled={locked} checked={logToFile}
          onChange={event => setLogToFile(event.target.checked)} />
      </label>
      <label className="trace-field"><span>Logfile directory:</span>
        <span className="acq-elf">
          <input aria-label="Trace logfile directory" disabled={locked || !logToFile} value={logDirectory}
            onChange={event => setLogDirectory(event.target.value)} />
          <button type="button" aria-label="choose Trace log directory" disabled={locked || !logToFile}
            onClick={() => {
              const next = window.prompt("Logfile directory", logDirectory || "logs");
              if (next != null) setLogDirectory(next.trim());
            }}>...</button>
        </span>
      </label>
      {targetChoices.length > 0 && <dialog className="mcu-dialog" open aria-label="Select target">
        <form method="dialog" onSubmit={event => { event.preventDefault(); setTargetChoices([]); }}>
          <h2>Select target</h2>
          <input aria-label="target search" value={targetQuery} onChange={event => setTargetQuery(event.target.value)} />
          <ul className="mcu-groups">
            {targetChoices.filter(name => name.toLowerCase().includes(targetQuery.trim().toLowerCase())).slice(0, 200).map(name => (
              <li key={name}><button type="button" onClick={() => { setTarget(name); setTargetChoices([]); }}>{name}</button></li>
            ))}
          </ul>
          <button type="submit">Done</button>
        </form>
      </dialog>}
    </div>
  );

  const plots = views.map((item, index) => ({item, index})).filter(entry => entry.item.visible);

  return (
    <section ref={viewer} className="mcu-page" aria-label="Trace Viewer" style={{fontSize: "calc(13px * var(--mcu-font, 1))"}}>
      <ViewerMenu sampling="" acquisition={acquisition} locked={locked}
        files={<ProjectFiles project={project} warning={warning}
          rename={name => setProject(current => ({...current, name}))}
          replace={replace} />} />
      <div className="mcu-body">
        <aside className="mcu-side">
          <button type="button" className={`mcu-run ${running ? "is-running" : status?.error ? "is-error" : "is-stopped"}`}
            data-viewer-action="run" disabled={!serial && !running} onClick={() => { void toggle(); }}>
            {running ? "RUNNING" : `STOPPED${status?.error ? " " + status.error : ""}`}
          </button>
          <h2>Settings</h2>
          <div className="trace-settings">
            <label className="trace-field">
              <span>core frequency [kHz]</span>
              <input aria-label="core frequency" disabled={locked} value={String(core)}
                onChange={event => setCore(Number(event.target.value) || 0)} />
            </label>
            <label className="trace-field">
              <span>trace prescaler</span>
              <input aria-label="trace prescaler" disabled={locked} value={String(prescaler)}
                onChange={event => setPrescaler(Number(event.target.value) || 0)} />
            </label>
            <label className="trace-field">
              <span>trigger channel</span>
              <select aria-label="trigger channel" disabled={locked} value={trigger}
                onChange={event => setTrigger(event.target.value)}>
                <option>OFF</option>
                {TRACE_CHANNELS.map(channel => <option key={channel}>{channel}</option>)}
              </select>
            </label>
            <label className="trace-field">
              <span>trigger level</span>
              <input aria-label="trigger level" disabled={locked} value={String(level)}
                onChange={event => setLevel(Number(event.target.value) || 0)} />
            </label>
            <label className="trace-field">
              <span>should reset</span>
              <input aria-label="should reset" type="checkbox" disabled={locked} checked={reset}
                onChange={event => setReset(event.target.checked)} />
            </label>
          </div>
          <h2>Indicators <HelpMark text="Indicators help to ascess the quality of trace waveforms. Look out for red indicators that tell you a frame might be misinterpreted. In such cases try to increase the trace prescaler or limit the number of active trace channels."/></h2>
          <ul className="mcu-indicators">
            {indicators.map(([label, value]) => (
              <li key={label} className={
                label === "error frames in view" || label === "delayed timestamp 3 in view" ? "is-bad"
                  : label === "delayed timestamp 1" || label === "delayed timestamp 2" ? "is-warn" : undefined
              }><span>{label}:</span><span>{value}</span></li>
            ))}
          </ul>
          <h2>Channels <HelpMark text="Uncheck a channel to disable it and free some of the SWO pin bandwidth."/></h2>
          <div className="trace-channels">
            <ul className="mcu-groups" aria-label="trace channels">
              {TRACE_CHANNELS.map((channel, index) => (
                <li key={channel}>
                  <input type="checkbox" disabled={locked} aria-label={`trace ${channel}`}
                    checked={views[index].visible} onChange={event => patch(index, {visible: event.target.checked})} />
                  <button type="button" aria-pressed={selected === channel} onClick={() => setSelected(channel)}>
                    {channel} &quot;{views[index].alias}&quot;
                  </button>
                </li>
              ))}
            </ul>
            <div className="trace-channel-edit">
              <label className="trace-field">
                <span>alias</span>
                <input aria-label="alias" disabled={locked} value={view.alias}
                  onChange={event => patch(selectedIndex, {alias: event.target.value})} />
              </label>
              <label className="trace-field">
                <span>domain</span>
                <select aria-label="domain" disabled={locked} value={view.domain}
                  onChange={event => patch(selectedIndex, {domain: event.target.value as ChannelView["domain"]})}>
                  <option>analog</option>
                  <option>digital</option>
                </select>
              </label>
              {view.domain === "analog" && <label className="trace-field">
                <span>type</span>
                <select aria-label="type" disabled={locked} value={view.type}
                  onChange={event => patch(selectedIndex, {type: event.target.value})}>
                  {TRACE_TYPES.map(type => <option key={type}>{type}</option>)}
                </select>
              </label>}
              <label className="trace-field">
                <span>markers</span>
                <input type="checkbox" aria-label="trace markers" disabled={locked} checked={view.markers}
                  onChange={event => {
                    patch(selectedIndex, {markers: event.target.checked});
                    if (event.target.checked && !markerTimes[selectedIndex]) {
                      setMarkerTimes(current => ({...current, [selectedIndex]: markerSpan()}));
                    }
                  }} />
              </label>
              <label className="trace-field">
                <span>statistics</span>
                <select aria-label="statistics" disabled={locked} value={statOn ? view.alias : ""}
                  onChange={event => { setStatOn(Boolean(event.target.value)); setSelectRange(false); }}>
                  <option value="">OFF</option>
                  <option value={view.alias}>{view.alias}</option>
                </select>
              </label>
              {!running && statOn && <div className="mcu-stats mcu-stats-window" role="dialog" aria-label="Statistics">
                <strong>Statistics</strong>
                <label>select range
                  <input type="checkbox" aria-label="select range" checked={selectRange}
                    onChange={event => {
                      setSelectRange(event.target.checked);
                      if (event.target.checked) setStatRange(current => current ?? rangeSpan());
                      else setStatRange(null);
                    }} />
                </label>
                <p>
                  <input type="color" aria-label={"statistics color " + view.alias} value={channelColors[selectedIndex] ?? "#00ffff"}
                    onChange={event => setChannelColors(current => current.map((item, index) => index === selectedIndex ? event.target.value : item))} />
                  {view.alias}
                </p>
                {analogStats && <>
                  <p>t0: {analogStats.t0.toFixed(5)}</p>
                  <p>t1: {analogStats.t1.toFixed(5)}</p>
                  <p>t1-t0: {analogStats.dt.toFixed(5)}</p>
                  <p>min: {analogStats.min.toPrecision(6)}</p>
                  <p>max: {analogStats.max.toPrecision(6)}</p>
                  <p>mean: {analogStats.mean.toPrecision(6)}</p>
                  <p>stddev: {analogStats.stddev.toPrecision(6)}</p>
                </>}
                {digitalStats && <>
                  <p>t0: {digitalStats.t0.toFixed(5)}</p>
                  <p>t1: {digitalStats.t1.toFixed(5)}</p>
                  <p>t1-t0: {digitalStats.dt.toFixed(5)}</p>
                  <p>Lmin: {digitalStats.Lmin.toPrecision(6)}</p>
                  <p>Lmax: {digitalStats.Lmax.toPrecision(6)}</p>
                  <p>Hmin: {digitalStats.Hmin.toPrecision(6)}</p>
                  <p>Hmax: {digitalStats.Hmax.toPrecision(6)}</p>
                  <p>fmin: {digitalStats.fmin.toPrecision(6)}</p>
                  <p>fmax: {digitalStats.fmax.toPrecision(6)}</p>
                </>}
              </div>}
            </div>
          </div>
          {note && <p role="status">{note}</p>}
        </aside>
        <section className="mcu-plots" aria-label="Trace Plots">
          <h2>Trace Plots</h2>
          {plots.map(({item, index}, order) => (
            <TracePlot key={TRACE_CHANNELS[index]} times={status?.times ?? []}
              points={status?.channels[index]?.points ?? []} view={item} color={channelColors[index] ?? traceChannelColor(index, false)} first={order === 0} running={running} viewport={viewport}
              markers={item.markers ? markerTimes[index] : undefined}
              range={index === selectedIndex && selectRange ? statRange ?? undefined : undefined}
              trigger={trigger === TRACE_CHANNELS[index] ? level : undefined}
              errorTimes={status?.error_times} delayedTimes={status?.delayed3_times}
              onSelect={() => setSelected(TRACE_CHANNELS[index])}
              onTrigger={trigger === TRACE_CHANNELS[index] ? next => setLevel(next) : undefined}
              onMarker={item.markers ? (which, time) => setMarkerTimes(current => ({
                ...current, [index]: {...(current[index] ?? markerSpan()), [which]: time},
              })) : undefined}
              onRange={index === selectedIndex ? (which, time) => setStatRange(current => ({...(current ?? rangeSpan()), [which]: time})) : undefined} />
          ))}
        </section>
      </div>
    </section>
  );
}
