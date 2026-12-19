import {ChannelHighlight} from "./ChannelHighlight";
import {moveVariables,selectVariables,type ChannelDrag} from "./variableSelection";
import {useContext,useRef,useState} from "react";
import type {Project,VariableConfig} from "./project";
import {readObjects} from "@/features/firmware/elf";
import {limits} from "./plotData";
import {VariableEditor,type VariableEdit} from "./VariableEditor";
import {formatValue,type SourceRow,type VariableRow} from "./variableModel";

interface Props {
  rows:VariableRow[];
  sources:SourceRow[];
  remove:(ids:string[])=>void;
  data:ReadonlyMap<string,number[]>;
  draggedChannel:{current:ChannelDrag|null};
  addToPlot?: (ids:string[])=>void;
  patch:(change:Partial<Project>)=>void;
  edit:(ids:string[],change:VariableConfig)=>void;
  focus:(id:string,multi:boolean)=>void;
}

export function Variables({sources,remove,addToPlot,rows,data,draggedChannel,patch,edit,focus}:Props) {
  const [editor,setEditor] = useState<VariableEdit | null>(null);
  const highlight = useContext(ChannelHighlight);
  const anchor = useRef<string | undefined>(undefined);
  const [sort,setSort] = useState<"manual"|"asc"|"desc">("manual");
  const [menu,setMenu] = useState<{x:number;y:number} | null>(null);
  const [query,setQuery]=useState("");
  const [group,setGroup]=useState("");
  const [star,setStar]=useState(false);
  const [picked,setPicked]=useState<string[]>([]);
  const [message,setMessage]=useState("");
  const file=useRef<HTMLInputElement>(null);
  const groups=[...new Set(rows.map(r=>r.config.group).filter(Boolean))];
  const shown=rows.filter(r=>(!star||r.config.favorite) && (!group||r.config.group===group) &&
    (r.name+" "+r.original+" "+r.address).toLowerCase().includes(query.trim().toLowerCase()));
  if (sort!=="manual") shown.sort((a,b)=>(sort==="asc"?1:-1)*a.name.localeCompare(b.name,undefined,{numeric:true}));
  const selected = new Set(picked);
  const pickedRows = rows.filter(item=>selected.has(item.id));
  const activeIds = pickedRows.filter(item=>!item.offline).map(item=>item.id);
  const filteredOut = pickedRows.length - shown.filter(item=>selected.has(item.id)).length;
  const current=pickedRows.find(r=>r.id===picked[0]) ?? pickedRows[0];
  const apply=(change:VariableConfig)=>edit(pickedRows.map(item=>item.id),change);
  const [page,setPage]=useState(0);
  const start=Math.min(page,Math.max(0,Math.ceil(shown.length/50)-1))*50;

  return <section className="vars" onKeyDown={e=>{if(e.key==="Escape") setMenu(null);}}>
    {editor && <VariableEditor request={editor} rows={rows} sources={sources} close={()=>setEditor(null)}
      save={(id,config)=>{
        edit([id],config); setPicked([id]); anchor.current=id;
        if(editor.kind!=="Properties") {
          setGroup(""); setStar(false); setQuery(config.alias ?? ""); setPage(0);
        }
      }}/>}
    {menu && current && <>
      <div className="var-dismiss" onPointerDown={()=>setMenu(null)} onContextMenu={e=>{e.preventDefault();setMenu(null);}}/>
      <div className="var-context" role="menu" aria-label="变量操作"
        style={{left:menu.x,top:menu.y}} onClick={()=>setMenu(null)}>
        <button role="menuitem" onClick={()=>setEditor({kind:"New"})}>New</button>
        <button role="menuitem" disabled={pickedRows.length!==1} onClick={()=>setEditor({kind:"Copy",row:current})}>Copy</button>
        <button role="menuitem" onClick={()=>{
          if (!window.confirm("从变量表和所有图中移除所选 "+pickedRows.length+" 个变量？采集通道和已录数据不会删除。")) return;
          remove(pickedRows.map(r=>r.id));setPicked([]);anchor.current=undefined;
          setGroup("");setQuery("");setStar(false);highlight.show();
        }}>Delete</button>
        <button role="menuitem" disabled={pickedRows.length!==1}
          onClick={()=>setEditor({kind:"Properties",row:current})}>Properties</button>
        <button role="menuitem" autoFocus disabled={!addToPlot || !activeIds.length}
          onClick={()=>addToPlot?.(activeIds)}>添加到当前图 ({activeIds.length})</button>
        <button role="menuitem" onClick={()=>apply({hidden:false})}>显示所选</button>
        <button role="menuitem" onClick={()=>apply({hidden:true})}>隐藏所选</button>
        <button role="menuitem" onClick={()=>apply({favorite:!current.config.favorite})}>
          {current.config.favorite?"取消收藏":"收藏所选"}</button>
        <button role="menuitem" onClick={()=>setPicked([])}>清空选择</button>
      </div>
    </>}
    <div className="var-head"><strong>Variables</strong>
      <button disabled={!sources.length} onClick={()=>setEditor({kind:"New"})}>Add variable</button>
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
    <div className="var-order">
      <select aria-label="变量排序" value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(0);}}>
        <option value="manual">手动排序</option><option value="asc">名称升序</option><option value="desc">名称降序</option>
      </select>
      <button disabled={!activeIds.length || !addToPlot} onClick={()=>addToPlot?.(activeIds)}>
        添加到当前图 ({activeIds.length})
      </button>
    </div>
    <div className="variable-scroller"><table className="mcu-table"><thead><tr>
      <th><input type="checkbox" aria-label="全选变量" checked={!!shown.length && shown.every(r=>selected.has(r.id))}
        onChange={e=>setPicked(e.target.checked?shown.map(r=>r.id):[])}/></th>
      <th>Name</th><th>当前值</th><th>最小</th><th>最大</th><th>Address</th><th>Type</th>
    </tr></thead><tbody>
    {shown.slice(start,start+50).map(item=>{
      const values=data.get(item.id)||[];
      const [min,max]=limits(values);
      const fmt=(n:number)=>formatValue(n,item.config);
      return <tr key={item.id} data-picked={selected.has(item.id)} data-highlight={highlight.id===item.id}
        onMouseEnter={()=>highlight.show(item.id)} onMouseLeave={()=>highlight.show()}
        onContextMenu={e=>{
          e.preventDefault();
          if (!selected.has(item.id)) {setPicked([item.id]);anchor.current=item.id;}
          setMenu({x:Math.max(0,Math.min(e.clientX,window.innerWidth-190)),
            y:Math.max(0,Math.min(e.clientY,window.innerHeight-338))});
        }}
        onDragOver={e=>{if(sort==="manual" && draggedChannel.current) {e.preventDefault();e.dataTransfer.dropEffect="move";}}}
        onDrop={e=>{
          e.preventDefault();
          const drag=draggedChannel.current;
          draggedChannel.current=null;
          if(!drag || sort!=="manual") return;
          patch({order:moveVariables(rows.map(r=>r.id),drag.ids,item.id)});
        }}>
        <td><input type="checkbox" aria-label={"选择 "+item.name} checked={selected.has(item.id)}
          onChange={e=>{anchor.current=item.id;setPicked(e.target.checked?[...picked,item.id]:picked.filter(id=>id!==item.id));}}/></td>
        <td><span className="mcu-name">
          {!item.offline && <input type="checkbox" aria-label={"显示 "+item.name} checked={!item.config.hidden}
            onChange={e=>edit([item.id],{hidden:!e.target.checked})}/>}
          <span className="mcu-swatch" style={{background:item.color}}/>
          <button draggable onDoubleClick={()=>setEditor({kind:"Properties",row:item})} title={item.original+" · "+item.unit} onDragStart={e=>{
            e.dataTransfer.setData("text/plain",item.id);e.dataTransfer.effectAllowed="copyMove";draggedChannel.current={
              source:item.id, ids:selected.has(item.id)?pickedRows.map(r=>r.id):[item.id]
            };
          }} onDragEnd={()=>{draggedChannel.current=null;}} onClick={e=>{
            setPicked(selectVariables(shown.map(r=>r.id),picked,anchor.current,item.id,e.shiftKey,e.ctrlKey||e.metaKey));
            if (!e.shiftKey || !shown.some(r=>r.id===anchor.current)) anchor.current=item.id;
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
      <b>已选 {pickedRows.length}{filteredOut > 0 && "（含筛选外 " + filteredOut + " 项）"}</b>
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
