import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";

export function RefreshSelect({refreshMs,setRefreshMs,label}:{
  refreshMs:number; setRefreshMs:(ms:number)=>void; label:string;
}) {
  return <select aria-label={label} title="仅调整显示刷新，不改变采样率" value={refreshMs}
    onChange={e=>setRefreshMs(Number(e.target.value))}>
    {[50,100,200,500].map(ms => <option key={ms} value={ms}>刷新 {ms} ms</option>)}
  </select>;
}

export function AcquisitionSettings({monitor, elfName, chooseElf}:{
  monitor:Pick<LiveMonitor,"status">; elfName:string; chooseElf:()=>void;
}) {
  const rate = monitor.status ? String(monitor.status.rate_hz) : "";
  return <div className="acq-info acq-mcu">
    <h3>General</h3>
    <label className="trace-field"><span>*.elf file:</span>
      <span className="acq-elf">
        <input aria-label="*.elf file" readOnly value={elfName} placeholder="" />
        <button type="button" aria-label="选择 *.elf" onClick={chooseElf}>...</button>
      </span>
    </label>
    <label className="trace-field"><span>Refresh vars on *.elf change:</span>
      <input type="checkbox" aria-label="Refresh vars on *.elf change" disabled />
    </label>
    <label className="trace-field"><span>Stop on *.elf change:</span>
      <input type="checkbox" aria-label="Stop on *.elf change" disabled />
    </label>
    <label className="trace-field"><span>Sampling [Hz]:</span>
      <input aria-label="Sampling [Hz]" readOnly value={rate} />
    </label>
    <label className="trace-field"><span>Max points:</span>
      <input aria-label="Max points" readOnly value="2048" />
    </label>
    <label className="trace-field"><span>Max view points:</span>
      <input aria-label="Max view points" readOnly value="2048" />
    </label>
    <h3>Debug Probe</h3>
    <label className="trace-field"><span>Debug probe:</span>
      <select aria-label="Debug probe" disabled defaultValue="STLINK"><option>STLINK</option><option>JLINK</option></select>
    </label>
    <label className="trace-field"><span>Debug probe S/N:</span>
      <select aria-label="Debug probe S/N" disabled defaultValue=""><option value="">No devices found</option></select>
    </label>
    <label className="trace-field"><span>SWD speed [kHz]:</span>
      <input aria-label="SWD speed [kHz]" disabled value="" readOnly />
    </label>
    <h3>Logging</h3>
    <label className="trace-field"><span>Log to file:</span>
      <input type="checkbox" aria-label="Log to file" disabled />
    </label>
    <label className="trace-field"><span>Logfile directory:</span>
      <input aria-label="Logfile directory" disabled value="" readOnly />
    </label>
    <h3>Advanced</h3>
    <label className="trace-field"><span>GDB command:</span>
      <input aria-label="GDB command" disabled value="gdb" readOnly />
    </label>
    <p className="acq-note">当前采集走仿真器。探针、日志和 GDB 保持关闭。*.elf 只用于离线符号。</p>
  </div>;
}
