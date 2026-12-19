import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {CaptureState} from "./useCapture";

type Controls = Pick<LiveMonitor, "status" | "frame" | "busy" | "startRecording" | "stopRecording" | "notice">;

export function CaptureMenu({monitor, capture}: {monitor: Controls; capture: CaptureState}) {
  const active = monitor.status?.stream === "streaming";
  const recording = monitor.status?.recording === "recording";
  const ready = active && monitor.frame && !monitor.busy && !capture.view && !capture.pending;
  return <>
    <button type="button" disabled={!ready} onClick={() => capture.arm("freeze")}>冻结窗口</button>
    <button type="button" disabled={!active || monitor.busy} onClick={recording ? monitor.stopRecording : monitor.startRecording}>
      {recording ? "结束录制" : "开始录制"}
    </button>
  </>;
}

export function CaptureBar({monitor, capture}: {monitor: Controls; capture: CaptureState}) {
  const active = monitor.status?.stream === "streaming";
  const {view, pending, total, length, offset} = capture;
  if (!view && !pending && !monitor.notice) return null;
  return <div className="capture-status" aria-label="采集工具">
    {view ? <>
      <strong>已冻结</strong>
      <button type="button" onClick={capture.reset}>{active ? "恢复实时" : "返回停采窗口"}</button>
      <select aria-label="窗口样本数" value={length} onChange={e => capture.resize(Number(e.target.value))}>
        {[64,128,256,512,1024,total].filter(n => n <= total).filter((n,i,a) => a.indexOf(n) === i)
          .map(n => <option key={n} value={n}>{n} 点</option>)}
      </select>
      <input aria-label="历史位置" type="range" min={0} max={Math.max(0, total-length)} value={offset}
        onChange={e => capture.setOffset(Number(e.target.value))} />
      <span>#{view.frame.first_sample_index} – #{view.frame.last_sample_index}</span>
    </> : pending ? <>
      <strong>读取窗口…</strong>
      <button type="button" onClick={capture.reset}>取消捕获</button>
      {capture.columns.error && <span role="alert">{capture.columns.error}</span>}
    </> : null}
    {monitor.notice && <span role="status">{monitor.notice}</span>}
  </div>;
}
