import {useEffect,useRef,useState} from "react";
import type {VariableConfig} from "./project";
import type {SourceRow,VariableRow} from "./variableModel";

export type VariableEdit = {kind:"New"|"Copy"|"Properties"; row?:VariableRow};
interface Props {
  request:VariableEdit;
  rows:VariableRow[];
  sources:SourceRow[];
  save:(id:string,config:VariableConfig)=>void;
  close:()=>void;
}

export function VariableEditor({request,rows,sources,save,close}:Props) {
  const {kind,row}=request;
  const editing=kind==="Properties";
  const ref=useRef<HTMLDialogElement>(null);
  const [sourceId,setSourceId]=useState(row?.sourceId ?? sources[0]?.id ?? "");
  const source=sources.find(s=>s.id===sourceId);
  const [name,setName]=useState(row ? row.name+(editing?"":" copy") : "");
  const [config,setConfig]=useState<VariableConfig>({...row?.config});
  const [error,setError]=useState("");
  const fixed=editing && row?.id===row?.sourceId;
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog className="mcu-dialog variable-editor" ref={ref} aria-label="Variable Edit" onClose={close}>
    <form onSubmit={event=>{
      event.preventDefault();
      if (!source) {setError("请选择有效的数据源变量");return;}
      const alias=name.trim() || source.name;
      if (!editing && rows.length >= 5000) {setError("变量数已达到工程上限");return;}
      if (rows.some(r=>r.name===alias && (!editing || r.id!==row?.id))) {
        setError("Variable already exists!");return;
      }
      const restore=kind==="New" && !rows.some(r=>r.id===source.id);
      const id=editing && row ? row.id : restore ? source.id : "watch:"+crypto.randomUUID();
      save(id,{...config,alias,color:config.color ?? (kind==="Copy" ? row?.color : undefined),removed:false,sourceId:id===sourceId?undefined:sourceId});
      ref.current?.close();
    }}>
      <h2>Variable Edit · {kind}</h2>
      <label>名称<input autoFocus maxLength={128} value={name} placeholder={source?.name}
        onChange={e=>{setName(e.target.value);setError("");}}/></label>
      <label>跟踪变量<select disabled={fixed} value={sourceId} onChange={e=>{setSourceId(e.target.value);setError("");}}>
        {!source && <option value={sourceId}>来源不可用</option>}
        {sources.map(s=><option key={s.id} value={s.id}>{s.name} · {s.source} · {s.address}</option>)}
      </select></label>
      <label>Address<output>{source?.address && source.address!=="—" ? source.address : "NOT FOUND!"}</output></label>
      <label>Type<output>{source?.type ?? "—"}</output></label>
      {source?.offline && <small>离线 ELF 符号只显示元数据，不读取设备。</small>}
      <label>单位<input value={config.unit ?? source?.unit ?? ""} maxLength={32}
        onChange={e=>setConfig({...config,unit:e.target.value})}/></label>
      <label>分组<input value={config.group ?? ""} maxLength={64}
        onChange={e=>setConfig({...config,group:e.target.value})}/></label>
      <label>格式<select value={config.format ?? "dec"}
        onChange={e=>setConfig({...config,format:e.target.value as VariableConfig["format"]})}>
        <option value="dec">十进制</option><option value="hex">十六进制</option><option value="bin">二进制</option>
      </select></label>
      <label>小数位<input type="number" min={0} max={10} required disabled={!!config.format && config.format!=="dec"}
        value={config.precision ?? 3} onChange={e=>setConfig({...config,precision:Number(e.target.value)})}/></label>
      <label>颜色<input type="color" value={config.color ?? row?.color ?? "#2378ba"}
        onChange={e=>setConfig({...config,color:e.target.value})}/></label>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={()=>ref.current?.close()}>取消</button>
        <button type="submit" disabled={!source}>Done</button></footer>
    </form>
  </dialog>;
}
