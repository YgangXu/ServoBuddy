import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {CaptureState} from "./useCapture";

type Controls = Pick<LiveMonitor, "status" | "frame" | "busy" | "startRecording" | "stopRecording" | "notice">;

export function CaptureBar({monitor, capture, refreshMs, setRefreshMs}: {monitor: Controls; capture: CaptureState; refreshMs: number; setRefreshMs: (ms: number) => void}) {
  const active = monitor.status?.stream === "streaming";
  const recording = monitor.status?.recording === "recording";
  const {view, pending, total, length, offset} = capture;
  const ready = active && monitor.frame && !monitor.busy;
  return <div className="plot-tools capture-bar" aria-label="采集工具">
    <select aria-label="曲线刷新周期" title="仅调整显示刷新，不改变采样率" value={refreshMs} onChange={e => setRefreshMs(Number(e.target.value))}>
      {[50,100,200,500].map(ms => <option key={ms} value={ms}>刷新 {ms} ms</option>)}
    </select>
    {view ? <>
      <strong>已冻结</strong>
      <button onClick={capture.reset}>{active ? "恢复实时" : "返回停采窗口"}</button>
      <select aria-label="窗口样本数" value={length} onChange={e => capture.resize(Number(e.target.value))}>
        {[64,128,256,512,1024,total].filter(n => n <= total).filter((n,i,a) => a.indexOf(n) === i)
          .map(n => <option key={n} value={n}>{n} 点</option>)}
      </select>
      <input aria-label="历史位置" type="range" min={0} max={total-length} value={offset}
        onChange={e => capture.setOffset(Number(e.target.value))} />
      <span>#{view.frame.first_sample_index} – #{view.frame.last_sample_index}</span>
    </> : pending ? <>
      <strong>读取窗口…</strong>
      <button onClick={capture.reset}>取消捕获</button>
      {capture.columns.error && <span role="alert">{capture.columns.error}</span>}
    </> : <>
      <button disabled={!ready} onClick={() => capture.arm("freeze")}>冻结窗口</button>
    </>}
    <button disabled={!active || monitor.busy} onClick={recording ? monitor.stopRecording : monitor.startRecording}>
      {recording ? "结束录制" : "开始录制"}
    </button>
    {monitor.notice && <span role="status">{monitor.notice}</span>}
  </div>;
}
