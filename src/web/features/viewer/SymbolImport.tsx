import {forwardRef,useEffect,useImperativeHandle,useMemo,useRef,useState} from "react";
import type {Project,SymbolInfo} from "./project";
import {applySymbols,planSymbols,symbolId} from "./symbolUpdate";
import {inspectObjects} from "../firmware/elf";
import {HelpMark} from "./HelpMark";

interface Props {
  project:Project;
  commit:(changes:Partial<Project>)=>void;
  refreshOnElf?:boolean;
  stopOnElf?:boolean;
  onElfChange?:()=>void;
}
export interface SymbolImportHandle {choose:()=>void}

export const SymbolImport = forwardRef<SymbolImportHandle, Props>(function SymbolImport({
  project,commit,refreshOnElf,stopOnElf,onElfChange,
}, ref) {
  const file=useRef<HTMLInputElement>(null);
  const chosen=useRef<File | null>(null);
  const stamp=useRef(0);
  const worker=useRef<Worker | null>(null);
  const sequence=useRef(0);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [open,setOpen]=useState(false);
  const [objects,setObjects]=useState<SymbolInfo[]>([]);
  const [stale,setStale]=useState(false);
  const [spin,setSpin]=useState(0);
  useImperativeHandle(ref, () => ({choose: () => file.current?.click()}));
  function abort() {
    sequence.current++;
    worker.current?.terminate();
    worker.current=null;
  }
  useEffect(()=>()=>abort(),[]);
  async function parse(input:File) {
    const id=++sequence.current;
    setStatus(""); setBusy(true);
    try {
      if (input.size>64*1024*1024) throw new Error("文件超过 64 MiB");
      const data=await input.arrayBuffer();
      if (id!==sequence.current) return null;
      const result=inspectObjects(data);
      abort(); setBusy(false);
      return result;
    } catch (error) {
      if (id===sequence.current) { abort(); setBusy(false); setStatus(String(error)); }
      return null;
    }
  }
  async function refreshList() {
    if (!chosen.current) { file.current?.click(); return; }
    const result = await parse(chosen.current);
    if (result) setObjects(result.objects);
  }
  async function updateAddresses() {
    if (!chosen.current) { setStatus("请先选择 *.elf"); return; }
    const result = await parse(chosen.current);
    if (!result) return;
    const changes = planSymbols(project, result.objects, true, result.truncated).filter(item => item.allowed);
    commit({...applySymbols(project, changes), elfName: chosen.current.name});
    setStale(false);
    setStatus("已更新 " + changes.length + " 个地址");
  }
  useEffect(() => {
    if (!chosen.current) return;
    const timer = window.setInterval(() => {
      const current = chosen.current;
      if (!current || current.lastModified === stamp.current) return;
      stamp.current = current.lastModified;
      setStale(true);
      if (stopOnElf) onElfChange?.();
      if (refreshOnElf) void updateAddresses();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [refreshOnElf, stopOnElf, project]);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setSpin(value => value + 1), 50);
    return () => window.clearInterval(timer);
  }, [busy]);
  const mark = busy ? " " + "|/-\\"[spin & 3] : "";
  const elfReady = Boolean(project.elfName);
  return <>
    <button disabled={busy || !elfReady} onClick={() => { setOpen(true); void refreshList(); }}>Import variables from *.elf</button>
    <button disabled={busy || !elfReady} onClick={() => { void updateAddresses(); }}>
      {stale && !refreshOnElf ? "Click to reload *.elf changes!" : "Update variable addresses" + mark}
    </button>
    <input ref={file} type="file" hidden accept=".elf,.axf" aria-label="ELF 文件" onChange={e=>{
      const input=e.target.files?.[0]; e.target.value="";
      if (!input) return;
      chosen.current = input;
      stamp.current = input.lastModified;
      commit({elfName: input.name});
      if (open) void refreshList();
    }}/>
    {busy && <small role="status">Refresh</small>}
    {status && <small role="status">{status}</small>}
    {open && <ImportVariables objects={objects} project={project} busy={busy} mark={mark} refresh={() => { void refreshList(); }}
      dismiss={() => setOpen(false)} apply={selected => {
        const existing = new Set(project.symbols.map(item => item.name));
        const skipped = selected.filter(item => existing.has(item.name)).map(item => item.name);
        const additions = selected.filter(item => !existing.has(item.name));
        if (project.symbols.length + additions.length > 2000) throw new Error("工程最多保存 2000 个符号");
        commit({symbols: project.symbols.concat(additions), elfName: chosen.current?.name ?? project.elfName});
        if (skipped.length) setStatus("The following variables were already imported: " + skipped.join(", "));
        else setStatus("已导入 " + additions.length + " 个离线符号");
      }}/>}
  </>;
});

function ImportVariables({objects, project, busy, mark, refresh, dismiss, apply}:{
  objects:SymbolInfo[]; project:Project; busy:boolean; mark:string; refresh:()=>void; dismiss:()=>void;
  apply:(items:SymbolInfo[])=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [query,setQuery]=useState("");
  const [selected,setSelected]=useState<ReadonlySet<string>>(new Set());
  const [error,setError]=useState("");
  useEffect(()=>{dialog.current?.showModal();},[]);
  const term=query.toLowerCase().trim();
  const filtered=useMemo(()=>objects.filter(item=>item.name.toLowerCase().includes(term)),[objects,term]);
  function toggle(name:string, additive:boolean) {
    setSelected(current => {
      const next = additive ? new Set(current) : new Set<string>();
      if (additive && next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }
  return <dialog className="mcu-dialog symbol-preview" ref={dialog} aria-label="Import Variables" onClose={dismiss}>
    <h2>Import Variables</h2>
    <button type="button" disabled={busy} onClick={refresh}>{"Refresh" + mark}</button>
    <label>search <input aria-label="search" value={query} onChange={e=>setQuery(e.target.value)} />
      <HelpMark text="Import feature is still in Beta. If you're unable to find your variable on the list please open an issue on GitHub (remember to attach your *.elf file)."/>
    </label>
    <div className="axis-results"><table>
      <thead><tr><th>Name</th><th>Address</th></tr></thead>
      <tbody>{filtered.map(item =>
        <tr key={symbolId(item)} data-active={selected.has(item.name)}
          onClick={event => toggle(item.name, event.ctrlKey || event.metaKey)}>
          <td>{item.name}</td><td>{item.address}</td>
        </tr>)}</tbody>
    </table></div>
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => {
      try {
        apply(objects.filter(item => selected.has(item.name)));
      } catch (err) { setError(String(err)); }
    }}>Import ({selected.size})</button>
    <button type="button" onClick={() => dialog.current?.close()}>Done</button>
  </dialog>;
}
