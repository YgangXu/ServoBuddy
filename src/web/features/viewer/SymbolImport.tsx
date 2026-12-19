import {forwardRef,useEffect,useImperativeHandle,useMemo,useRef,useState} from "react";
import type {Project,SymbolInfo} from "./project";
import {applySymbols,planSymbols,symbolId} from "./symbolUpdate";
import {inspectObjects} from "../firmware/elf";
import {ApiError, apiRequest} from "@/services/api/client";
import {HelpMark} from "./HelpMark";
import {loadElf, saveElf} from "./elfCache";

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
  const handle=useRef<FileSystemFileHandle | null>(null);
  const stamp=useRef(0);
  const worker=useRef<Worker | null>(null);
  const sequence=useRef(0);
  const gdbNote=useRef("");
  const pending=useRef<"import" | "update" | null>(null);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [open,setOpen]=useState(false);
  const [objects,setObjects]=useState<SymbolInfo[]>([]);
  const [stale,setStale]=useState(false);
  const [spin,setSpin]=useState(0);
  useImperativeHandle(ref, () => ({choose: () => { void chooseFile(); }}));
  async function chooseFile() {
    const picker = (window as Window & {showOpenFilePicker?: (options: unknown) => Promise<FileSystemFileHandle[]>}).showOpenFilePicker;
    if (!picker) { file.current?.click(); return; }
    try {
      const [picked] = await picker({types:[{description:"ELF", accept:{"application/octet-stream":[".elf",".axf"]}}]});
      await accept(await picked.getFile(), picked);
    } catch (error) {
      if ((error as {name?: string}).name !== "AbortError") setStatus(String(error));
    }
  }
  async function accept(input: File, picked?: FileSystemFileHandle) {
    chosen.current = input;
    handle.current = picked ?? null;
    stamp.current = input.lastModified;
    const same = project.elfName === input.name || project.elfPath.endsWith(input.name);
    commit({elfName: input.name, elfPath: same && project.elfPath ? project.elfPath : input.name});
    try { await saveElf(input.name, await input.arrayBuffer(), picked); }
    catch { setStatus("Could not remember the *.elf. Choose it again after reopening the project."); }
    const next = pending.current;
    pending.current = null;
    if (next === "update") void updateAddresses();
    else if (next === "import" || open) {
      setOpen(true);
      void refreshList();
    }
  }
  useEffect(() => {
    if (chosen.current || !project.elfName) return;
    let cancel = false;
    void loadElf(project.elfName).then(async stored => {
      if (cancel || !stored || chosen.current) return;
      if (stored.handle) {
        try {
          const permission = await (stored.handle as FileSystemFileHandle & {queryPermission?: (desc: {mode: "read"}) => Promise<PermissionState>}).queryPermission?.({mode:"read"});
          if (permission === "granted") {
            const latest = await stored.handle.getFile();
            chosen.current = latest;
            handle.current = stored.handle;
            stamp.current = latest.lastModified;
            return;
          }
        } catch { /* fall back to the saved bytes */ }
      }
      chosen.current = new File([stored.data], stored.name);
      stamp.current = chosen.current.lastModified;
    }).catch(() => undefined);
    return () => { cancel = true; };
  }, [project.elfName]);
  function abort() {
    sequence.current++;
    worker.current?.terminate();
    worker.current=null;
  }
  useEffect(()=>()=>abort(),[]);
  async function parse(input:File, names?:string[]) {
    const id=++sequence.current;
    setStatus(""); gdbNote.current=""; setBusy(true);
    try {
      if (input.size>64*1024*1024) throw new Error("File exceeds 64 MiB");
      const data=await input.arrayBuffer();
      if (id!==sequence.current) return null;
      const result=await readSymbols(data, project.acquisition.gdbCommand, note => {
        gdbNote.current=note;
        if (id===sequence.current) setStatus(note);
      }, names);
      abort(); setBusy(false);
      return result;
    } catch (error) {
      if (id===sequence.current) { abort(); setBusy(false); setStatus(String(error)); }
      return null;
    }
  }
  async function refreshList() {
    if (!chosen.current) { void chooseFile(); return; }
    const result = await parse(chosen.current);
    if (result) setObjects(result.objects);
  }
  async function updateAddresses(symbols = project.symbols, note = "") {
    if (!chosen.current) {
      pending.current = "update";
      setStatus("Select the project *.elf");
      void chooseFile();
      return;
    }
    const names = [...new Set([
      ...symbols.map(item => item.name),
      ...Object.values(project.variables).flatMap(item => item.trackedName ? [item.trackedName] : []),
    ])];
    const result = await parse(chosen.current, names);
    if (!result) return;
    const current = {...project, symbols};
    const changes = planSymbols(current, result.objects, true, result.truncated).filter(item => item.allowed);
    commit({...applySymbols(current, changes), elfName: chosen.current.name, elfPath: chosen.current.name});
    setStale(false);
    setStatus(note || gdbNote.current || ("Updated " + changes.length + " addresses"));
  }
  useEffect(() => {
    const timer = window.setInterval(() => {
      void (async () => {
        if (handle.current) {
          try {
            const latest = await handle.current.getFile();
            if (latest.lastModified === stamp.current) return;
            chosen.current = latest;
            stamp.current = latest.lastModified;
            void saveElf(latest.name, await latest.arrayBuffer(), handle.current);
          } catch { return; }
        } else {
          const current = chosen.current;
          if (!current || current.lastModified === stamp.current) return;
          stamp.current = current.lastModified;
        }
        setStale(true);
        if (stopOnElf) onElfChange?.();
        if (refreshOnElf) void updateAddresses();
      })();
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
    <button disabled={busy || !elfReady} onClick={() => {
      if (!chosen.current) {
        pending.current = "import";
        setStatus("Select the project *.elf");
        void chooseFile();
        return;
      }
      setOpen(true);
      void refreshList();
    }}>Import variables from *.elf</button>
    <button disabled={busy || !elfReady} onClick={() => { void updateAddresses(); }}>
      {stale && !refreshOnElf ? "Click to reload *.elf changes!" : "Update variable addresses" + mark}
    </button>
    <input ref={file} type="file" hidden accept=".elf,.axf" aria-label="ELF file" onChange={e=>{
      const input=e.target.files?.[0]; e.target.value="";
      if (!input) return;
      void accept(input);
    }}/>
    {busy && <small role="status">Refresh</small>}
    {status && <small role="status">{status}</small>}
    {open && <ImportVariables objects={objects} project={project} busy={busy} mark={mark} refresh={() => { void refreshList(); }}
      dismiss={() => setOpen(false)} apply={selected => {
        const existing = new Set(project.symbols.map(item => item.name));
        const skipped = selected.filter(item => existing.has(item.name)).map(item => item.name);
        const additions = selected.filter(item => !existing.has(item.name));
        if (project.symbols.length + additions.length > 2000) throw new Error("A project can store at most 2000 symbols");
        const symbols = project.symbols.concat(additions);
        commit({symbols, elfName: chosen.current?.name ?? project.elfName, elfPath: chosen.current?.name ?? project.elfPath});
        const note = skipped.length ? "The following variables were already imported: " + skipped.join(", ") : "";
        setStatus(note);
        void updateAddresses(symbols, note);
      }}/>}
  </>;
});

function bytesToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

async function readSymbols(data: ArrayBuffer, gdbCommand: string, note: (text: string) => void, names?: string[]) {
  try {
    const remote = await apiRequest<{objects: SymbolInfo[]; truncated: boolean}>("/api/v1/elf/symbols", {
      method: "POST",
      body: {gdb_command: gdbCommand, elf_base64: bytesToBase64(data), ...(names ? {names} : {})},
    });
    if (remote.objects.length) return remote;
  } catch (error) {
    if (error instanceof ApiError && error.message.includes("GDB executable error")) note(error.message);
  }
  return inspectObjects(data);
}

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
