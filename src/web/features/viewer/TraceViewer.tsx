import {useEffect, useMemo, useRef, useState} from "react";
import {fetchProbes, fetchTargetName} from "@/features/monitor/api";
import {apiRequest} from "@/services/api/client";
import {ProjectFiles, restoreDraft} from "./ProjectFiles";
import {useViewerKeys} from "./useViewerKeys";
import {ViewerMenu} from "./ViewerMenu";

const TRACE_CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "CH8", "CH9"];
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];

interface TraceStatus {
  state: string;
  error: string;
  indicators: Record<string, number>;
  times: number[];
  channels: {id: number; points: Array<number | null>}[];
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

function TracePlot({times, points, view, running, viewport}: {
  times: number[]; points: Array<number | null>; view: ChannelView; running: boolean; viewport: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext("2d");
    if (!node || !context) return;
    context.clearRect(0, 0, node.width, node.height);
    const samples = points.map(raw => interpret(raw, view));
    const visible = samples.map((value, index) => ({value, time: times[index]})).filter(item => item.value != null && item.time != null);
    if (visible.length < 2) return;
    let t0 = visible[0].time;
    const t1 = visible[visible.length - 1].time;
    if (running) t0 = t1 - Math.max(1e-9, (t1 - visible[0].time) * viewport / 100);
    const windowed = visible.filter(item => item.time >= t0);
    const values = windowed.map(item => Number(item.value));
    const digital = view.domain === "digital";
    const low = digital ? -0.25 : Math.min(...values);
    const high = digital ? 1.25 : Math.max(...values);
    const span = Math.max(1e-9, high - low);
    context.beginPath();
    context.strokeStyle = "#1d4f91";
    windowed.forEach((item, index) => {
      const x = ((item.time - t0) / Math.max(1e-9, t1 - t0)) * (node.width - 16) + 8;
      const y = node.height - 8 - ((Number(item.value) - low) / span) * (node.height - 16);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
    if (!running && view.markers && windowed.length) {
      const x0 = windowed[Math.floor(windowed.length * 0.25)].time;
      const x1 = windowed[Math.floor(windowed.length * 0.75)].time;
      for (const mark of [x0, x1]) {
        const x = ((mark - t0) / Math.max(1e-9, t1 - t0)) * (node.width - 16) + 8;
        context.beginPath();
        context.strokeStyle = "#333";
        context.moveTo(x, 0);
        context.lineTo(x, node.height);
        context.stroke();
      }
    }
  }, [times, points, view, running, viewport]);
  return <figure className="trace-plot">
    <figcaption>{view.alias}</figcaption>
    <canvas ref={canvas} width={900} height={140} aria-label={view.alias + " waveform"} />
  </figure>;
}

export function TraceViewer() {
  const viewer = useViewerKeys();
  const [session, setSession] = useState(restoreDraft);
  const [selected, setSelected] = useState(TRACE_CHANNELS[0]);
  const [probe, setProbe] = useState<"STLINK" | "JLINK">("STLINK");
  const [serial, setSerial] = useState("");
  const [devices, setDevices] = useState<string[]>([]);
  const [speed, setSpeed] = useState(10000);
  const [target, setTarget] = useState("");
  const [targetChoices, setTargetChoices] = useState<string[]>([]);
  const [targetQuery, setTargetQuery] = useState("");
  const [core, setCore] = useState(160000);
  const [prescaler, setPrescaler] = useState(10);
  const [trigger, setTrigger] = useState("OFF");
  const [level, setLevel] = useState(0.9);
  const [reset, setReset] = useState(false);
  const [maxPoints, setMaxPoints] = useState(10000);
  const [viewport, setViewport] = useState(10);
  const [timeout, setTimeoutSeconds] = useState(2);
  const [logToFile, setLogToFile] = useState(false);
  const [logDirectory, setLogDirectory] = useState("logs");
  const [views, setViews] = useState<ChannelView[]>(TRACE_CHANNELS.map(name => ({
    alias: name, domain: "digital", type: "uint32_t", visible: false, markers: false,
  })));
  const [status, setStatus] = useState<TraceStatus | null>(null);
  const [note, setNote] = useState("");
  const running = status?.state === "running";
  const locked = running;
  const selectedIndex = TRACE_CHANNELS.indexOf(selected);
  const view = views[selectedIndex];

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
          <button type="button" aria-label="刷新 Trace 探针" disabled={locked} onClick={() => { void refreshDevices(); }}>@</button>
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
          <button type="button" aria-label="读取 Trace 目标名" disabled={locked || !serial}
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
          <button type="button" aria-label="选择 Trace 日志目录" disabled={locked || !logToFile}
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
    <section ref={viewer} className="mcu-page" aria-label="Trace Viewer">
      <ViewerMenu sampling="— Hz" acquisition={acquisition} locked={locked}
        files={<ProjectFiles project={session.project} warning={session.warning}
          rename={name => setSession(current => ({...current, project: {...current.project, name}}))}
          replace={project => setSession({project, warning: ""})} />} />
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
          <h2>Indicators</h2>
          <ul className="mcu-indicators">
            {indicators.map(([label, value]) => (
              <li key={label}><span>{label}:</span><span>{value}</span></li>
            ))}
          </ul>
          <h2>Channels</h2>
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
                  onChange={event => patch(selectedIndex, {markers: event.target.checked})} />
              </label>
            </div>
          </div>
          {note && <p role="status">{note}</p>}
        </aside>
        <section className="mcu-plots" aria-label="Trace Plots">
          <h2>Trace Plots</h2>
          {plots.map(({item, index}) => (
            <TracePlot key={TRACE_CHANNELS[index]} times={status?.times ?? []}
              points={status?.channels[index]?.points ?? []} view={item} running={running} viewport={viewport} />
          ))}
          {!plots.length && <p className="mcu-empty">没有启用的通道时不画曲线。</p>}
          {!!plots.length && !(status?.times.length) && <p className="mcu-empty">没有 SWO 样本时不画曲线。</p>}
        </section>
      </div>
    </section>
  );
}
