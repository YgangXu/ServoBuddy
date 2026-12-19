import {useEffect, useState} from "react";
import {fetchProbes} from "@/features/monitor/api";
import {clampAcquisition, type Acquisition} from "./project";

export function RefreshSelect({refreshMs,setRefreshMs,label}:{
  refreshMs:number; setRefreshMs:(ms:number)=>void; label:string;
}) {
  return <select aria-label={label} title="仅调整显示刷新，不改变采样率" value={refreshMs}
    onChange={e=>setRefreshMs(Number(e.target.value))}>
    {[50,100,200,500].map(ms => <option key={ms} value={ms}>刷新 {ms} ms</option>)}
  </select>;
}

export function AcquisitionSettings({acquisition, elfName, chooseElf, change, locked}:{
  acquisition:Acquisition; elfName:string; chooseElf:()=>void;
  change:(next:Acquisition)=>void; locked?:boolean;
}) {
  const [devices, setDevices] = useState<string[]>([]);
  const [draft, setDraft] = useState(acquisition);
  useEffect(() => { setDraft(acquisition); }, [acquisition]);
  function commit(next: Acquisition) {
    const clamped = clampAcquisition(next);
    setDraft(clamped);
    change(clamped);
  }
  async function refreshDevices(kind: Acquisition["probe"] = draft.probe) {
    try {
      const listed = await fetchProbes(kind);
      setDevices(listed.devices);
      if (listed.devices.length && !listed.devices.includes(draft.probeSerial)) {
        commit({...draft, probe: kind, probeSerial: listed.devices[0]});
      }
    } catch {
      setDevices([]);
    }
  }
  useEffect(() => { void refreshDevices(draft.probe); }, [draft.probe]);
  const field = (label: string, value: string, key: keyof Acquisition, numeric = false) =>
    <label className="trace-field"><span>{label}</span>
      <input aria-label={label} disabled={locked} value={value}
        onChange={event => setDraft({...draft, [key]: numeric ? Number(event.target.value) : event.target.value})}
        onBlur={() => commit(draft)} />
    </label>;
  return <div className="acq-info acq-mcu">
    <h3>General</h3>
    <label className="trace-field"><span>*.elf file:</span>
      <span className="acq-elf">
        <input aria-label="*.elf file" readOnly value={elfName} placeholder="" />
        <button type="button" aria-label="选择 *.elf" disabled={locked} onClick={chooseElf}>...</button>
      </span>
    </label>
    <label className="trace-field"><span>Refresh vars on *.elf change:</span>
      <input type="checkbox" aria-label="Refresh vars on *.elf change" disabled={locked}
        checked={draft.refreshOnElf} onChange={event => commit({...draft, refreshOnElf: event.target.checked})} />
    </label>
    <label className="trace-field"><span>Stop on *.elf change:</span>
      <input type="checkbox" aria-label="Stop on *.elf change" disabled={locked}
        checked={draft.stopOnElf} onChange={event => commit({...draft, stopOnElf: event.target.checked})} />
    </label>
    {field("Sampling [Hz]:", String(draft.sampleHz), "sampleHz", true)}
    {field("Max points:", String(draft.maxPoints), "maxPoints", true)}
    {field("Max view points:", String(draft.maxViewPoints), "maxViewPoints", true)}
    <h3>Debug Probe</h3>
    <label className="trace-field"><span>Debug probe:</span>
      <select aria-label="Debug probe" disabled={locked} value={draft.probe}
        onChange={event => commit({...draft, probe: event.target.value as Acquisition["probe"], probeSerial: ""})}>
        <option>STLINK</option><option>JLINK</option>
      </select>
    </label>
    <label className="trace-field"><span>Debug probe S/N:</span>
      <span className="acq-elf">
        <select aria-label="Debug probe S/N" disabled={locked} value={draft.probeSerial}
          onChange={event => commit({...draft, probeSerial: event.target.value})}>
          <option value="">{devices.length ? "" : "No devices found"}</option>
          {devices.map(serial => <option key={serial}>{serial}</option>)}
        </select>
        <button type="button" aria-label="刷新探针" disabled={locked} onClick={() => { void refreshDevices(); }}>@</button>
      </span>
    </label>
    {field("SWD speed [kHz]:", String(draft.swdKHz), "swdKHz", true)}
    {draft.probe === "JLINK" && <>
      <label className="trace-field"><span>Target name:</span>
        <span className="acq-elf">
          <input aria-label="Target name" disabled={locked} value={draft.targetName}
            onChange={event => setDraft({...draft, targetName: event.target.value})}
            onBlur={() => commit(draft)} />
          <button type="button" aria-label="读取目标名" disabled={locked}>...</button>
        </span>
      </label>
      <label className="trace-field"><span>Mode:</span>
        <select aria-label="Mode" disabled={locked} value={draft.probeMode}
          onChange={event => commit({...draft, probeMode: event.target.value as Acquisition["probeMode"]})}>
          <option>NORMAL</option><option>HSS</option>
        </select>
      </label>
    </>}
    <h3>Logging</h3>
    <label className="trace-field"><span>Log to file:</span>
      <input type="checkbox" aria-label="Log to file" disabled={locked}
        checked={draft.logToFile} onChange={event => commit({...draft, logToFile: event.target.checked})} />
    </label>
    <label className="trace-field"><span>Logfile directory:</span>
      <span className="acq-elf">
        <input aria-label="Logfile directory" disabled={locked || !draft.logToFile} value={draft.logDirectory}
          onChange={event => setDraft({...draft, logDirectory: event.target.value})}
          onBlur={() => commit(draft)} />
        <button type="button" aria-label="选择日志目录" disabled={locked || !draft.logToFile}
          onClick={() => {
            const next = window.prompt("Logfile directory", draft.logDirectory || "logs");
            if (next != null) commit({...draft, logDirectory: next.trim()});
          }}>...</button>
      </span>
    </label>
    <h3>Advanced</h3>
    {field("GDB command:", draft.gdbCommand, "gdbCommand")}
    <p className="acq-note">当前采集仍走仿真器。探针列表只做发现，不连接设备，也不读写目标。日志写到工作区内的 CSV。</p>
  </div>;
}
