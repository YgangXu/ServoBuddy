import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {CaptureState} from "./useCapture";

type Controls = Pick<LiveMonitor, "status" | "frame" | "busy" | "startRecording" | "stopRecording" | "notice">;

export function CaptureMenu({monitor, capture}: {monitor: Controls; capture: CaptureState}) {
  const active = monitor.status?.stream === "streaming";
  const recording = monitor.status?.recording === "recording";
  const ready = active && monitor.frame && !monitor.busy && !capture.view && !capture.pending;
  return <>
    <button type="button" disabled={!ready} onClick={() => capture.arm("freeze")}>Freeze window</button>
    <button type="button" disabled={!active || monitor.busy} onClick={recording ? monitor.stopRecording : monitor.startRecording}>
      {recording ? "Stop recording" : "Start recording"}
    </button>
  </>;
}

export function CaptureBar({monitor, capture}: {monitor: Controls; capture: CaptureState}) {
  const active = monitor.status?.stream === "streaming";
  const {view, pending, total, length, offset} = capture;
  if (!view && !pending && !monitor.notice) return null;
  return <div className="capture-status" aria-label="capture tools">
    {view ? <>
      <strong>Frozen</strong>
      <button type="button" onClick={capture.reset}>{active ? "Resume live" : "Return to stopped window"}</button>
      <select aria-label="window samples" value={length} onChange={e => capture.resize(Number(e.target.value))}>
        {[64,128,256,512,1024,total].filter(n => n <= total).filter((n,i,a) => a.indexOf(n) === i)
          .map(n => <option key={n} value={n}>{n} samples</option>)}
      </select>
      <input aria-label="history position" type="range" min={0} max={Math.max(0, total-length)} value={offset}
        onChange={e => capture.setOffset(Number(e.target.value))} />
      <span>#{view.frame.first_sample_index} – #{view.frame.last_sample_index}</span>
    </> : pending ? <>
      <strong>Reading window…</strong>
      <button type="button" onClick={capture.reset}>Cancel capture</button>
      {capture.columns.error && <span role="alert">{capture.columns.error}</span>}
    </> : null}
    {monitor.notice && <span role="status">{monitor.notice}</span>}
  </div>;
}
