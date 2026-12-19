import {useEffect,useRef,useState} from "react";
import type {VariableConfig} from "./project";
import type {SourceRow,VariableRow} from "./variableModel";
import {clampBits} from "./postprocess";
import {AxisVariablePicker} from "./AxisVariablePicker";
import {HelpMark} from "./HelpMark";

export type VariableEdit = {kind:"Properties"; row:VariableRow};
interface Props {
  request:VariableEdit;
  rows:VariableRow[];
  sources:SourceRow[];
  save:(id:string,config:VariableConfig)=>void;
  close:()=>void;
}

const types = ["unknown","uint8_t","int8_t","uint16_t","int16_t","uint32_t","int32_t","float"];
const highLevels = ["-","signed fixed point","unsigned fixed point"] as const;

export function VariableEditor({request,rows,sources,save,close}:Props) {
  const {row}=request;
  const ref=useRef<HTMLDialogElement>(null);
  const [name,setName]=useState(row.name);
  const [config,setConfig]=useState<VariableConfig>({...row.config});
  const [tracked,setTracked]=useState(config.trackedName || row.original);
  const [picking,setPicking]=useState<"tracked" | "base" | null>(null);
  const [error,setError]=useState("");
  const updateFromElf = config.updateFromElf !== false;
  const manual = Boolean(config.trackedName) && updateFromElf;
  const source = sources.find(item => item.name === tracked) ?? sources.find(item => item.id === row.sourceId);
  useEffect(()=>{ref.current?.showModal();},[]);
  function commit(nextName = name, next = config, nextTracked = tracked) {
    const alias = nextName.trim() || row.original;
    if (rows.some(item => item.name === alias && item.id !== row.id)) {
      setError("Variable already exists!");
      return false;
    }
    const match = sources.find(item => item.name === nextTracked);
    save(row.id, {...next, alias, trackedName: next.trackedName, sourceId: match && match.id !== row.id ? match.id : next.sourceId});
    return true;
  }
  return <><dialog className="mcu-dialog variable-editor" ref={ref} aria-label="Variable Edit" onClose={close}>
    <h2>Variable Edit</h2>
    <h3>General</h3>
    <label>name:<span className="acq-elf"><input autoFocus aria-label="name" maxLength={128} value={name}
      onChange={e=>{setName(e.target.value);setError("");}}
      onBlur={()=>{commit();}}/><HelpMark text="Name has to be unique - it can be different from tracked variable name if you specify it manually below."/></span></label>
    <label>specify tracked name:
      <span className="acq-elf">
        <input type="checkbox" aria-label="specify tracked name" disabled={!updateFromElf}
          checked={manual} onChange={e=>setConfig({...config, trackedName: e.target.checked ? tracked : undefined})}/>
        <HelpMark text="Check if you'd like to specify a different variable name that will be sampled."/>
      </span>
    </label>
    <label>tracked variable:
      <span className="acq-elf">
        <input aria-label="tracked variable" disabled={!manual} value={tracked}
          onChange={e=>setTracked(e.target.value)}
          onBlur={()=>{ if (manual && !sources.some(item => item.name === tracked)) setError("Tracked variable doesn't exist!"); }}/>
        <button type="button" className="acq-wide" disabled={!manual} onClick={()=>setPicking("tracked")}>select...</button>
        <HelpMark text="Select or type an imported variable name from the *.elf file."/>
      </span>
    </label>
    <label>update from *.elf:
      <span className="acq-elf">
        <input type="checkbox" aria-label="update from *.elf" checked={updateFromElf}
          onChange={e=>setConfig({...config, updateFromElf: e.target.checked, trackedName: undefined})}/>
        <HelpMark text="Check if the variable address and size should be automatically updated from *.elf file."/>
      </span>
    </label>
    <label>address:<input aria-label="address" disabled={updateFromElf}
      value={config.address ?? (source?.address && source.address !== "—" ? source.address : "")}
      onChange={e=>setConfig({...config, address: e.target.value})}/></label>
    <label>base type:<select aria-label="base type" disabled={updateFromElf}
      value={config.baseType ?? (row.type === "f32" ? "float" : types.includes(row.type) ? row.type : "unknown")}
      onChange={e=>setConfig({...config, baseType: e.target.value})}>
      {types.map(type => <option key={type}>{type}</option>)}
    </select></label>
    <h3>Postprocessing <HelpMark text="Applies transformation [(value >> shift) & mask] after sampling and before interpretation."/></h3>
    <label>shift right:<input aria-label="shift right" inputMode="numeric" value={config.shift ?? 0}
      onChange={e=>setConfig({...config, shift: clampBits(Number(e.target.value) || 0, config.baseType || row.type)})}/></label>
    <label>mask:<input aria-label="mask" value={config.mask ?? "0xFFFFFFFF"}
      onChange={e=>setConfig({...config, mask: e.target.value})}/></label>
    <h3>Interpretation <HelpMark text="Interpret integer numbers as fixed point variables."/></h3>
    <label>type:<select aria-label="type" value={config.highLevel ?? "-"}
      onChange={e=>setConfig({...config, highLevel: e.target.value as VariableConfig["highLevel"]})}>
      {highLevels.map(item => <option key={item}>{item}</option>)}
    </select></label>
    {(config.highLevel === "signed fixed point" || config.highLevel === "unsigned fixed point") && <>
      <label>fractional bits:<input aria-label="fractional bits" value={config.fractionalBits ?? 15}
        onChange={e=>setConfig({...config, fractionalBits: clampBits(Number(e.target.value) || 0, config.baseType || row.type)})}/></label>
      <label>base:<span className="acq-elf">
        <input aria-label="base" value={config.base ?? "1"}
          onChange={e=>setConfig({...config, base: e.target.value})}/>
        <button type="button" className="acq-wide" onClick={()=>setPicking("base")}>select...</button>
        <HelpMark text="Either type a new base (multiplier), or select a variable defined as base from the list of imported variables."/>
      </span></label>
    </>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="mcu-done" onClick={() => { if (commit()) ref.current?.close(); }}>Done</button>
  </dialog>
  {picking && <AxisVariablePicker rows={rows} selected={row.id} dismiss={()=>setPicking(null)}
    choose={id => {
      const picked = rows.find(item => item.id === id);
      if (picked && picking === "tracked") { setTracked(picked.original); setConfig({...config, trackedName: picked.original, sourceId: picked.sourceId}); }
      if (picked && picking === "base") setConfig({...config, base: picked.name});
      setPicking(null);
    }}/>}
  </>;
}
