import {forwardRef,useEffect,useImperativeHandle,useMemo,useRef,useState} from "react";
import type {Project,SymbolInfo} from "./project";
import {applySymbols,planSymbols,type SymbolChange} from "./symbolUpdate";

interface Props {
  project:Project;
  commit:(changes:Partial<Project>)=>void;
}
type Preview = {file:string; update:boolean; truncated:boolean; changes:SymbolChange[]};
export interface SymbolImportHandle {choose:()=>void}

export const SymbolImport = forwardRef<SymbolImportHandle, Props>(function SymbolImport({project,commit}, ref) {
  const file=useRef<HTMLInputElement>(null);
  const chosen=useRef<File | null>(null);
  const updating=useRef(false);
  const pending=useRef(false);
  const worker=useRef<Worker | null>(null);
  const sequence=useRef(0);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [preview,setPreview]=useState<Preview>();
  useImperativeHandle(ref, () => ({choose: () => { pending.current = false; file.current?.click(); }}));
  function abort() {
    sequence.current++;
    worker.current?.terminate();
    worker.current=null;
  }
  useEffect(()=>()=>abort(),[]);
  async function inspect(input:File) {
    const id=++sequence.current;
    setStatus(""); setBusy(true);
    function fail(message:string) {
      if (id!==sequence.current) return;
      abort(); setBusy(false); setStatus(message);
    }
    try {
      if (input.size>64*1024*1024) throw new Error("文件超过 64 MiB");
      const data=await input.arrayBuffer();
      if (id!==sequence.current) return;
      const task=new Worker(new URL("../firmware/elfPreview.worker.ts",import.meta.url),{type:"module"});
      worker.current=task;
      task.onerror=()=>fail("无法读取符号表，原工程未修改。");
      task.onmessageerror=()=>fail("符号预览失败，原工程未修改。");
      task.onmessage=({data:result}:MessageEvent<{objects:SymbolInfo[];truncated:boolean;error?:string}>)=>{
        if (id!==sequence.current) return;
        if (result.error) return fail(result.error);
        const update=updating.current;
        const changes=planSymbols(project,result.objects,update,result.truncated);
        abort(); setBusy(false);
        setPreview({file:input.name,update,truncated:result.truncated,changes});
      };
      task.postMessage(data,[data]);
    } catch(error) {fail(String(error));}
  }
  function start(update:boolean) {
    updating.current = update;
    if (chosen.current) void inspect(chosen.current);
    else { pending.current = true; file.current?.click(); }
  }
  const elfReady = Boolean(project.elfName);
  return <>
    <button disabled={busy || !elfReady} onClick={()=>start(false)}>Import variables from *.elf</button>
    <button disabled={busy || !elfReady} onClick={()=>start(true)}>Update variable addresses</button>
    <input ref={file} type="file" hidden accept=".elf,.axf" aria-label="ELF 文件" onChange={e=>{
      const input=e.target.files?.[0]; e.target.value="";
      if (!input) return;
      chosen.current = input;
      commit({elfName: input.name});
      if (pending.current) { pending.current = false; void inspect(input); }
    }}/>
    {busy && <button onClick={()=>{abort();setBusy(false);}}>取消解析</button>}
    {status && <small role="status">{status}</small>}
    {preview && <SymbolPreview preview={preview} dismiss={()=>setPreview(undefined)} apply={items=>{
      commit({...applySymbols(project,items), elfName: preview.file});
      setStatus((preview.update?"已更新 ":"已导入 ")+items.length+" 个离线符号");
    }}/>}
  </>;
});

function SymbolPreview({preview,dismiss,apply}:{
  preview:Preview; dismiss:()=>void; apply:(items:SymbolChange[])=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(0);
  const [error,setError]=useState("");
  const [selected,setSelected]=useState(new Set<SymbolChange>());
  useEffect(()=>{dialog.current?.showModal();},[]);
  const term=query.toLowerCase().trim();
  const filtered=useMemo(()=>preview.changes.filter(({before,after,reason})=>
    [before?.name,after?.name,before?.address,after?.address,reason].some(v=>v?.toLowerCase().includes(term))),[preview,term]);
  const eligible=filtered.filter(item=>item.allowed);
  const all=eligible.length>0 && eligible.every(item=>selected.has(item));
  function toggle(items:SymbolChange[],checked:boolean) {
    const next=new Set(selected);
    for(const item of items) checked ? next.add(item) : next.delete(item);
    setSelected(next);setError("");
  }
  return <dialog className="mcu-dialog symbol-preview" ref={dialog} aria-label="ELF 符号预览" onClose={dismiss}>
    <h2>{preview.update?"更新离线符号地址":"导入离线符号"} · {preview.file}</h2>
    <p>仅供离线查看，不验证设备 Build ID，不读取设备。
      {preview.update && "仅更新勾选行。未匹配项保留旧文件的记录。"}</p>
    {preview.truncated && <p role="alert">符号超过 2000 个，仅预览前 2000 个，已禁用地址更新。</p>}
    <input type="search" aria-label="搜索 ELF 符号" placeholder="名称、地址或状态" value={query}
      onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
    <div className="axis-results"><table>
      <thead><tr><th><input type="checkbox" aria-label="全选筛选结果" checked={all}
        disabled={!eligible.length} onChange={e=>toggle(eligible,e.target.checked)}/></th>
        <th>Name</th>{preview.update && <th>原地址</th>}<th>文件地址</th><th>字节</th><th>状态</th></tr></thead>
      <tbody>{filtered.slice(page*50,page*50+50).map(item=>{
        const {before,after}=item;
        const name=before?.name ?? after?.name;
        return <tr key={name+":"+(before??after)?.address} data-active={selected.has(item)}>
          <td><input aria-label={"选择符号 "+name+" "+(before??after)?.address} type="checkbox"
            checked={selected.has(item)} disabled={!item.allowed} onChange={e=>toggle([item],e.target.checked)}/></td>
          <td>{name}</td>{preview.update && <td>{before?.address}</td>}
          <td>{after?.address ?? "—"}</td><td>{after?.size ?? before?.size}</td><td>{item.reason}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button disabled={!page} onClick={()=>setPage(page-1)}>上一页</button>
      {page+1} / {Math.max(1,Math.ceil(filtered.length/50))} · {filtered.length} 项
      <button disabled={(page+1)*50>=filtered.length} onClick={()=>setPage(page+1)}>下一页</button>
      <button onClick={()=>dialog.current?.close()}>取消</button>
      <button disabled={!selected.size} onClick={()=>{
        try {apply(Array.from(selected));dialog.current?.close();}
        catch(err){setError(String(err));}
      }}>应用所选 ({selected.size})</button>
    </footer>
  </dialog>;
}
