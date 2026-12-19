import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";

interface RefreshProps {
  refreshMs: number;
  setRefreshMs: (ms:number) => void;
}

export function RefreshSelect({refreshMs,setRefreshMs,label}:RefreshProps & {label:string}) {
  return <select aria-label={label} title="仅调整显示刷新，不改变采样率" value={refreshMs}
    onChange={e=>setRefreshMs(Number(e.target.value))}>
    {[50,100,200,500].map(ms => <option key={ms} value={ms}>刷新 {ms} ms</option>)}
  </select>;
}

export function AcquisitionSettings({monitor,symbols,...refresh}:RefreshProps & {
  monitor:Pick<LiveMonitor,"status"|"link"|"frame"|"variables">; symbols:number;
}) {
  const {status,frame,link}=monitor;
  const quality=frame?.quality_summary;
  return <div className="acq-info acq-mcu">
    <h3>General</h3>
    <label className="trace-field"><span>*.elf file</span><input disabled value="" placeholder="未选择 *.elf" readOnly /></label>
    <label className="trace-field"><span>Sampling [Hz]</span><output>{status ? status.rate_hz : "—"}</output></label>
    <label className="trace-field"><span>显示周期</span><RefreshSelect {...refresh} label="设置显示周期"/></label>
    <h3>Debug Probe</h3>
    <label className="trace-field"><span>Debug probe</span>
      <select aria-label="debug probe" disabled defaultValue="STLINK"><option>STLINK</option><option>JLINK</option></select>
    </label>
    <p className="acq-note">当前采集走仿真器，不连接探针。ELF 仅用于离线查看。</p>
    <fieldset><legend>Simulator</legend>
      <dl>
        <dt>数据源</dt><dd>{status?.source_id || "—"}</dd>
        <dt>连接</dt><dd>{link==="down" ? "服务连接中断" : !status ? "—" : status.connected ? "已连接" : "未连接"}</dd>
        <dt>采集状态</dt><dd>{status?.stream ?? "—"}</dd>
        <dt>采集通道</dt><dd>{monitor.variables.length}</dd>
        <dt>录制状态</dt><dd>{status?.recording ?? "—"}</dd>
        <dt>离线 ELF 符号</dt><dd>{symbols}</dd>
      </dl>
    </fieldset>
    <fieldset><legend>Display</legend>
      <dl>
        <dt>最近显示帧</dt><dd>{frame ? "#" + frame.first_sample_index + " – #" + frame.last_sample_index : "—"}</dd>
        <dt>显示缓冲淘汰样本</dt><dd>{status?.display?.evicted_samples ?? "—"}</dd>
        <dt>显示丢弃批次</dt><dd>{status?.display?.dropped_batches ?? "—"}</dd>
        <dt>帧内缺失</dt><dd>{quality?.missing_count ?? "—"}</dd>
        <dt>帧内饱和</dt><dd>{quality?.saturated_count ?? "—"}</dd>
        <dt>帧内时钟不确定</dt><dd>{quality?.clock_uncertain_count ?? "—"}</dd>
      </dl>
      <small>显示缓冲计数独立于录制。— 表示暂无数据。</small>
    </fieldset>
    {status?.error && <p role="alert">{status.error}</p>}
  </div>;
}
