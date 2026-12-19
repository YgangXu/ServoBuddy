import {useEffect, useState} from "react";
import {apiRequest} from "@/services/api/client";
import {fetchProbes, fetchTargetName} from "@/features/monitor/api";
import {clampAcquisition, type Acquisition} from "./project";
import {HelpMark} from "./HelpMark";

function probeBody(draft: Acquisition) {
  return {
    kind: draft.probe, serial: draft.probeSerial, swd_khz: draft.swdKHz,
    target: draft.targetName, mode: draft.probeMode,
  };
}

async function fileBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(text);
}

export function RefreshSelect({refreshMs,setRefreshMs,label}:{
  refreshMs:number; setRefreshMs:(ms:number)=>void; label:string;
}) {
  return <select aria-label={label} title="Changes display refresh only" value={refreshMs}
    onChange={e=>setRefreshMs(Number(e.target.value))}>
    {[50,100,200,500].map(ms => <option key={ms} value={ms}>refresh {ms} ms</option>)}
  </select>;
}

export function AcquisitionSettings({acquisition, elfName, chooseElf, change, locked}:{
  acquisition:Acquisition; elfName:string; chooseElf:()=>void;
  change:(next:Acquisition)=>void; locked?:boolean;
}) {
  const [devices, setDevices] = useState<string[]>([]);
  const [targetNote, setTargetNote] = useState("");
  const [targetChoices, setTargetChoices] = useState<string[]>([]);
  const [targetQuery, setTargetQuery] = useState("");
  const [draft, setDraft] = useState(acquisition);
  const [flashNote, setFlashNote] = useState("");
  const [flashAddress, setFlashAddress] = useState("0x08000000");
  const [firmware, setFirmware] = useState<File | null>(null);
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
        <button type="button" aria-label="choose *.elf" disabled={locked} onClick={chooseElf}>...</button>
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
    <label className="trace-field"><span>Sampling [Hz]:</span>
      <span className="acq-elf">
        <input aria-label="Sampling [Hz]:" disabled={locked} value={String(draft.sampleHz)}
          onChange={event => setDraft({...draft, sampleHz: Number(event.target.value)})}
          onBlur={() => commit(draft)} />
        <HelpMark text="Maximum sampling frequency. Depending on the used debug probe it can be reached or not."/>
      </span>
    </label>
    <label className="trace-field"><span>Max points:</span>
      <span className="acq-elf">
        <input aria-label="Max points:" disabled={locked} value={String(draft.maxPoints)}
          onChange={event => setDraft({...draft, maxPoints: Number(event.target.value)})}
          onBlur={() => commit(draft)} />
        <HelpMark text="Max points used for a single series after which the oldest points will be overwritten."/>
      </span>
    </label>
    <label className="trace-field"><span>Max view points:</span>
      <span className="acq-elf">
        <input aria-label="Max view points:" disabled={locked} value={String(draft.maxViewPoints)}
          onChange={event => setDraft({...draft, maxViewPoints: Number(event.target.value)})}
          onBlur={() => commit(draft)} />
        <HelpMark text="Max points used for a single series that will be shown in the viewport without scroling."/>
      </span>
    </label>
    <h3>Debug Probe <HelpMark text="Select the debug probe type and the serial number of the probe to unlock the START button."/></h3>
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
          <option value="">{devices.length ? "" : "No debug probes found!"}</option>
          {devices.map(serial => <option key={serial}>{serial}</option>)}
        </select>
        <button type="button" aria-label="refresh probes" disabled={locked} onClick={() => { void refreshDevices(); }}>@</button>
      </span>
    </label>
    {field("SWD speed [kHz]:", String(draft.swdKHz), "swdKHz", true)}
    {draft.probe === "JLINK" && <>
      <label className="trace-field"><span>Target name:</span>
        <span className="acq-elf">
          <input aria-label="Target name" disabled={locked} value={draft.targetName}
            onChange={event => setDraft({...draft, targetName: event.target.value})}
            onBlur={() => commit(draft)} />
          <button type="button" aria-label="read target name" disabled={locked}
            onClick={() => {
              if (!draft.probeSerial) {
                setTargetNote("No debug probes found!");
                return;
              }
              void fetchTargetName(draft.probeSerial).then(result => {
                setTargetNote("");
                const devices = result.devices?.length ? result.devices : (result.target ? [result.target] : []);
                if (devices.length === 1) {
                  setTargetChoices([]);
                  commit({...draft, targetName: devices[0]});
                  return;
                }
                setTargetQuery("");
                setTargetChoices(devices);
              }).catch(error => setTargetNote(error instanceof Error ? error.message : "Could not read target name"));
            }}>...</button>
        </span>
      </label>
      <label className="trace-field"><span>Mode:</span>
        <select aria-label="Mode" disabled={locked} value={draft.probeMode}
          onChange={event => commit({...draft, probeMode: event.target.value as Acquisition["probeMode"]})}>
          <option>NORMAL</option><option>HSS</option>
        </select>
        <HelpMark text="Select normal or high speed sampling (HSS) mode"/>
      </label>
    </>}
    <h3>Logging <HelpMark text="Log all registered variables values to a selected log directory. File is created automatically and overwritten on each start."/></h3>
    <label className="trace-field"><span>Log to file:</span>
      <input type="checkbox" aria-label="Log to file" disabled={locked}
        checked={draft.logToFile} onChange={event => commit({...draft, logToFile: event.target.checked})} />
    </label>
    <label className="trace-field"><span>Logfile directory:</span>
      <span className="acq-elf">
        <input aria-label="Logfile directory" disabled={locked || !draft.logToFile} value={draft.logDirectory}
          onChange={event => setDraft({...draft, logDirectory: event.target.value})}
          onBlur={() => commit(draft)} />
        <button type="button" aria-label="choose log directory" disabled={locked || !draft.logToFile}
          onClick={() => {
            const next = window.prompt("Logfile directory", draft.logDirectory || "logs");
            if (next != null) commit({...draft, logDirectory: next.trim()});
          }}>...</button>
      </span>
    </label>
    <h3>Flash</h3>
    <label className="trace-field"><span>Firmware:</span>
      <input aria-label="Firmware" type="file" accept=".bin,.hex,.ihex,.elf" disabled={locked || !draft.probeSerial}
        onChange={event => setFirmware(event.target.files?.[0] ?? null)} />
    </label>
    <label className="trace-field"><span>Flash address:</span>
      <input aria-label="Flash address" disabled={locked || !draft.probeSerial} value={flashAddress}
        onChange={event => setFlashAddress(event.target.value)} />
    </label>
    <label className="trace-field"><span>Erase chip:</span>
      <button type="button" aria-label="Erase chip" disabled={locked || !draft.probeSerial}
        onClick={() => {
          if (!window.confirm("Erase the target flash?")) return;
          setFlashNote("");
          void apiRequest("/api/v1/probe/erase", {method: "POST", body: {probe: probeBody(draft)}})
            .then(() => setFlashNote("Flash erased"))
            .catch(error => setFlashNote(error instanceof Error ? error.message : "Erase failed"));
        }}>Erase</button>
    </label>
    <label className="trace-field"><span>Download:</span>
      <button type="button" aria-label="Download firmware" disabled={locked || !draft.probeSerial || !firmware}
        onClick={() => {
          if (!firmware || !window.confirm("Download firmware to the target?")) return;
          setFlashNote("");
          void fileBase64(firmware).then(content => apiRequest("/api/v1/probe/download", {method: "POST", body: {
            probe: probeBody(draft), name: firmware.name, content_base64: content, address: flashAddress,
          }})).then(() => setFlashNote("Firmware downloaded"))
            .catch(error => setFlashNote(error instanceof Error ? error.message : "Download failed"));
        }}>Download</button>
    </label>
    {flashNote && <p role="status">{flashNote}</p>}
    <h3>Advanced</h3>
    {field("GDB command:", draft.gdbCommand, "gdbCommand")}
    {targetNote && <p role="status">{targetNote}</p>}
    {targetChoices.length > 0 && <dialog className="mcu-dialog" open aria-label="Select target">
      <form method="dialog" onSubmit={event => { event.preventDefault(); setTargetChoices([]); }}>
        <h2>Select target</h2>
        <input aria-label="target search" value={targetQuery} onChange={event => setTargetQuery(event.target.value)} />
        <ul className="mcu-groups">
          {targetChoices.filter(name => name.toLowerCase().includes(targetQuery.trim().toLowerCase())).slice(0, 200).map(name => (
            <li key={name}>
              <button type="button" onClick={() => {
                commit({...draft, targetName: name});
                setTargetChoices([]);
              }}>{name}</button>
            </li>
          ))}
        </ul>
        <button type="submit">Done</button>
      </form>
    </dialog>}
    <p className="acq-note">Without a probe serial, STOPPED still starts simulator acquisition. A selected serial samples variables that have addresses. While RUNNING, Enter in Write value writes that variable. Erase and download require stopped acquisition and confirmation. A read or write failure stops or reports the error. Logs write a CSV inside the workspace.</p>
  </div>;
}
