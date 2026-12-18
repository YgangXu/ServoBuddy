import {useRef,useState} from "react";
import type {Project,VariableConfig} from "./project";
import {readObjects} from "@/features/firmware/elf";
import {limits} from "./plotData";
import {formatValue,type VariableRow} from "./variableModel";

interface Props {
  rows:VariableRow[];
  data:ReadonlyMap<string,number[]>;
  draggedChannel:{current:string|null};
  patch:(change:Partial<Project>)=>void;
  edit:(ids:string[],change:VariableConfig)=>void;
  focus:(id:string,multi:boolean)=>void;
}

export function Variables({rows,data,draggedChannel,patch,edit,focus}:Props) {
  const [query,setQuery]=useState("");
  const [group,setGroup]=useState("");
  const [star,setStar]=useState(false);
  const [picked,setPicked]=useState<string[]>([]);
  const [message,setMessage]=useState("");
  const file=useRef<HTMLInputElement>(null);
  const groups=[...new Set(rows.map(r=>r.config.group).filter(Boolean))];
  const shown=rows.filter(r=>(!star||r.config.favorite) && (!group||r.config.group===group) &&
    (r.name+" "+r.original+" "+r.address).toLowerCase().includes(query.trim().toLowerCase()));
  const current=rows.find(r=>r.id===picked[0]);
  const apply=(change:VariableConfig)=>edit(picked,change);
  const [page,setPage]=useState(0);
  const start=Math.min(page,Math.max(0,Math.ceil(shown.length/50)-1))*50;

  return <section className="vars">
    <div className="var-head"><strong>Variables</strong>
      <button onClick={()=>file.current?.click()}>导入 ELF</button>
      <input ref={file} type="file" hidden accept=".elf,.axf" aria-label="ELF 文件" onChange={async e=>{
        const f=e.target.files?.[0]; e.target.value="";
        if(!f) return;
        try {
          if(f.size>64*1024*1024) throw new Error("文件超过 64 MiB");
          const symbols=readObjects(await f.arrayBuffer());
          patch({symbols}); setPicked([]); setPage(0); setGroup(""); setQuery(""); setStar(false);
          setMessage("离线符号 "+symbols.length+" 项"+(symbols.length===2000?"（显示上限）":""));
        } catch(err) { setMessage(String(err)); }
      }}/>
      <button aria-pressed={star} title="仅收藏" onClick={()=>setStar(!star)}>★</button>
      <select aria-label="筛选变量组" value={group} onChange={e=>setGroup(e.target.value)}>
        <option value="">全部分组</option>{groups.map(g=><option key={g}>{g}</option>)}
      </select>
    </div>
    {message && <small>{message}</small>}
    <input type="search" placeholder="搜索变量、别名、地址" aria-label="search" value={query}
      onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
    <div className="variable-scroller"><table className="mcu-table"><thead><tr>
      <th><input type="checkbox" aria-label="全选变量" checked={!!shown.length && shown.every(r=>picked.includes(r.id))}
        onChange={e=>setPicked(e.target.checked?shown.map(r=>r.id):[])}/></th>
      <th>Name</th><th>当前值</th><th>最小</th><th>最大</th><th>Address</th><th>Type</th>
    </tr></thead><tbody>
    {shown.slice(start,start+50).map(item=>{
      const values=data.get(item.id)||[];
      const [min,max]=limits(values);
      const fmt=(n:number)=>formatValue(n,item.config);
      return <tr key={item.id} data-picked={picked.includes(item.id)}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{
          e.preventDefault();
          const id=e.dataTransfer.getData("text/plain")||draggedChannel.current;
          if(!id||id===item.id||!rows.some(r=>r.id===id)) return;
          const order=rows.map(r=>r.id);
          const from=order.indexOf(id),to=order.indexOf(item.id);
          order.splice(from,1); order.splice(to,0,id); patch({order});
        }}>
        <td><input type="checkbox" aria-label={"选择 "+item.name} checked={picked.includes(item.id)}
          onChange={e=>setPicked(e.target.checked?[...picked,item.id]:picked.filter(id=>id!==item.id))}/></td>
        <td><span className="mcu-name">
          {!item.offline && <input type="checkbox" aria-label={"显示 "+item.name} checked={!item.config.hidden}
            onChange={e=>edit([item.id],{hidden:!e.target.checked})}/>}
          <span className="mcu-swatch" style={{background:item.color}}/>
          <button draggable title={item.original+" · "+item.unit} onDragStart={e=>{
            e.dataTransfer.setData("text/plain",item.id);e.dataTransfer.effectAllowed="copyMove";draggedChannel.current=item.id;
          }} onDragEnd={()=>{draggedChannel.current=null;}} onClick={e=>{
            setPicked(e.ctrlKey||e.metaKey?[...new Set([item.id,...picked])]:[item.id]);
            if(!item.offline) focus(item.id,e.ctrlKey||e.metaKey);
          }}>{item.name}</button>{item.config.favorite?"★":""}</span></td>
        <td>{item.offline?"离线":fmt(values[values.length-1])+" "+item.unit}</td>
        <td>{fmt(min)}</td><td>{fmt(max)}</td><td>{item.address}</td><td>{item.type}</td>
      </tr>;
    })}
    </tbody></table></div>
    {shown.length>50 && <div><button disabled={!start} onClick={()=>setPage(start/50-1)}>上一页</button>
      {start+1} / {shown.length}<button disabled={start+50>=shown.length} onClick={()=>setPage(start/50+1)}>下一页</button></div>}
    {current && <div className="var-edit">
      <b>已选 {picked.length}</b>
      <button onClick={()=>apply({hidden:false})}>显示</button><button onClick={()=>apply({hidden:true})}>隐藏</button>
      <button onClick={()=>apply({favorite:!current.config.favorite})}>{current.config.favorite?"取消收藏":"收藏"}</button>
      <button onClick={()=>setPicked([])}>收起</button>
      {picked.length===1 && <label>别名<input maxLength={64} value={current.config.alias||""} onChange={e=>apply({alias:e.target.value})}/></label>}
      <label>分组<input maxLength={64} value={current.config.group||""} onChange={e=>{setGroup("");apply({group:e.target.value});}}/></label>
      <label>单位<input maxLength={32} value={current.unit} onChange={e=>apply({unit:e.target.value})}/></label>
      <label>颜色<input type="color" value={current.color} onChange={e=>apply({color:e.target.value})}/></label>
      <button onClick={()=>apply({color:undefined})}>自动配色</button>
      <label>格式<select value={current.config.format||"dec"} onChange={e=>apply({format:e.target.value as VariableConfig["format"]})}>
        <option value="dec">十进制</option><option value="hex">十六进制</option><option value="bin">二进制</option>
      </select></label>
      <label>小数位<input type="number" min={0} max={10} value={current.config.precision??3}
        onChange={e=>apply({precision:Math.max(0,Math.min(10,Math.trunc(+e.target.value)))})}/></label>
    </div>}
  </section>;
}
