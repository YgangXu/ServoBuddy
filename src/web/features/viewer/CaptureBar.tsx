import type {Project} from "./project";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {CaptureState} from "./useCapture";
import type {Trigger} from "./capture";

type Controls = Pick<LiveMonitor, "status" | "frame" | "variables" | "busy" | "startRecording" | "stopRecording" | "notice">;

export function CaptureBar({monitor, capture, refreshMs, setRefreshMs, trigger, updateTrigger}: {trigger:Project["trigger"]; updateTrigger:(t:Project["trigger"])=>void; monitor: Controls; capture: CaptureState; refreshMs: number; setRefreshMs: (ms: number) => void}) {
  const {channel,edge,post,level}=trigger;
  const id = monitor.variables.find(v=>v.id===channel)?.id || monitor.variables[0]?.id;
  const active = monitor.status?.stream === "streaming";
  const recording = monitor.status?.recording === "recording";
  const {view, pending, total, length, offset} = capture;
  const ready = active && monitor.frame && !monitor.busy;
  return <div className="plot-tools capture-bar" aria-label="采集工具">
    <select aria-label="曲线刷新周期" title="仅调整显示刷新，不改变采样率" value={refreshMs} onChange={e => setRefreshMs(Number(e.target.value))}>
      {[50,100,200,500].map(ms => <option key={ms} value={ms}>刷新 {ms} ms</option>)}
    </select>
    {view ? <>
      <strong>{view.hit == null ? "已冻结" : "触发点 #" + view.hit}</strong>
      <button onClick={capture.reset}>{active ? "恢复实时" : "返回停采窗口"}</button>
      <select aria-label="窗口样本数" value={length} onChange={e => capture.resize(Number(e.target.value))}>
        {[64,128,256,512,1024,total].filter(n => n <= total).filter((n,i,a) => a.indexOf(n) === i)
          .map(n => <option key={n} value={n}>{n} 点</option>)}
      </select>
      <input aria-label="历史位置" type="range" min={0} max={total-length} value={offset}
        onChange={e => capture.setOffset(Number(e.target.value))} />
      <span>#{view.frame.first_sample_index} – #{view.frame.last_sample_index}</span>
    </> : pending ? <>
      <strong>{pending === "freeze" ? "读取窗口…" : pending.hit != null ? "采集触发后样本…" : "等待触发 · " + pending.level}</strong>
      <button onClick={capture.reset}>取消捕获</button>
      {capture.columns.error && <span role="alert">{capture.columns.error}</span>}
    </> : <>
      <button disabled={!ready} onClick={() => capture.arm("freeze")}>冻结窗口</button>
      <select aria-label="触发通道" value={id || ""} onChange={e => updateTrigger({...trigger,channel:e.target.value})}>
        {monitor.variables.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      <select aria-label="触发边沿" value={edge} onChange={e => updateTrigger({...trigger,edge:e.target.value as Trigger["edge"]})}>
        <option value="rising">上升沿</option><option value="falling">下降沿</option>
      </select>
      <label>阈值 <input aria-label="触发阈值" type="number" step="any" style={{width:80}}
        value={level} onChange={e => updateTrigger({...trigger,level:e.target.value})} /></label>
      <select value={post} aria-label="触发后样本数" onChange={e => updateTrigger({...trigger,post:Number(e.target.value)})}>
        {[0,128,256,512,1024].map(n => <option key={n} value={n}>触发后 {n} 点</option>)}
      </select>
      <button disabled={!ready || !id || !level || !Number.isFinite(Number(level))}
        onClick={() => capture.arm({id, edge, post, level:Number(level), after:monitor.frame!.last_sample_index})}>单次触发</button>
    </>}
    <button disabled={!active || monitor.busy} onClick={recording ? monitor.stopRecording : monitor.startRecording}>
      {recording ? "结束录制" : "开始录制"}
    </button>
    {monitor.notice && <span role="status">{monitor.notice}</span>}
  </div>;
}
