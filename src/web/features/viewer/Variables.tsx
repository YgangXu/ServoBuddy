import {ChannelHighlight} from "./ChannelHighlight";
import {moveVariables,selectVariables,type ChannelDrag} from "./variableSelection";
import {useContext,useRef,useState,type Ref} from "react";
import type {Project,VariableConfig} from "./project";
import {SymbolImport,type SymbolImportHandle} from "./SymbolImport";
import {VariableEditor,type VariableEdit} from "./VariableEditor";
import {foundAddress,type SourceRow,type VariableRow} from "./variableModel";
import {copyVariableName, randomVariableColor} from "./variableCopy";

interface Props {
  project:Project;
  rows:VariableRow[];
  sources:SourceRow[];
  remove:(ids:string[])=>void;
  draggedChannel:{current:ChannelDrag|null};
  symbols?: Ref<SymbolImportHandle>;
  patch:(change:Partial<Project>)=>void;
  edit:(ids:string[],change:VariableConfig)=>void;
  focus:(id:string,multi:boolean)=>void;
  locked?:boolean;
  refreshOnElf?:boolean;
  stopOnElf?:boolean;
  onElfChange?:()=>void;
}

export function Variables({project,sources,remove,symbols,rows,draggedChannel,patch,edit,focus,locked=false,refreshOnElf,stopOnElf,onElfChange}:Props) {
  function nextName(prefix:string) {
    const names = new Set(rows.map(item => item.name));
    let index = 0;
    while (names.has(prefix + index)) index++;
    return prefix + index;
  }
  function addVariable(source:VariableRow | undefined, copy:boolean) {
    if (rows.length >= 5000) return;
    const id = "watch:" + crypto.randomUUID();
    if (copy) {
      if (!source) return;
      const alias = copyVariableName(source.name, new Set(rows.map(item => item.name)));
      const address = source.config.address || (source.address !== "—" && source.address !== "NOT FOUND!" ? source.address : undefined);
      const baseType = source.config.baseType || (source.type !== "—" ? source.type : undefined);
      patch({
        variables:{...project.variables,[id]:{
          alias, sourceId:source.sourceId, hidden:true, color:randomVariableColor(),
          trackedName:source.config.trackedName || source.original,
          address, baseType, shift:source.config.shift, highLevel:source.config.highLevel,
        }},
        order:[...project.order.filter(item => item !== id), id],
      });
      setPicked([id]);
      return;
    }
    const alias = nextName("-new");
    patch({
      variables:{...project.variables,[id]:{alias, sourceId:"manual", address:"0x20000000", baseType:"unknown",
        trackedName:alias, updateFromElf:false, hidden:true}},
      order:[...project.order.filter(item => item !== id), id],
    });
    setPicked([id]);
  }
  const [editor,setEditor] = useState<VariableEdit | null>(null);
  const highlight = useContext(ChannelHighlight);
  const anchor = useRef<string | undefined>(undefined);
  const [menu,setMenu] = useState<{x:number;y:number} | null>(null);
  const [query,setQuery]=useState("");
  const [picked,setPicked]=useState<string[]>([]);
  const shown=rows.filter(r=>(r.name+" "+r.original+" "+r.address).toLowerCase().includes(query.trim().toLowerCase()));
  const selected = new Set(picked);
  const pickedRows = rows.filter(item=>selected.has(item.id));
  const activeIds = pickedRows.filter(item=>!item.offline).map(item=>item.id);
  const current=pickedRows.find(r=>r.id===picked[0]) ?? pickedRows[0];
  const [page,setPage]=useState(0);
  const start=Math.min(page,Math.max(0,Math.ceil(shown.length/50)-1))*50;
  const address=(item:VariableRow)=>foundAddress(item);

  function choose(item:VariableRow, event:{shiftKey:boolean;ctrlKey:boolean;metaKey:boolean}) {
    setPicked(selectVariables(shown.map(r=>r.id),picked,anchor.current,item.id,event.shiftKey,event.ctrlKey||event.metaKey));
    if (!event.shiftKey || !shown.some(r=>r.id===anchor.current)) anchor.current=item.id;
    if(!item.offline) focus(item.id,event.ctrlKey||event.metaKey);
  }

  return <section className="vars" onKeyDown={e=>{if(e.key==="Escape") setMenu(null);}}>
    <fieldset className="vars-lock" disabled={locked}>
    {editor && <VariableEditor request={editor} rows={rows} sources={sources} close={()=>setEditor(null)}
      save={(id,config)=>{
        edit([id],config); setPicked([id]); anchor.current=id;
      }}/>}
    {menu && current && <>
      <div className="var-dismiss" onPointerDown={()=>setMenu(null)} onContextMenu={e=>{e.preventDefault();setMenu(null);}}/>
      <div className="var-context" role="menu" aria-label="variable menu"
        style={{left:menu.x,top:menu.y}} onClick={()=>setMenu(null)}>
        <button role="menuitem" onClick={()=>addVariable(undefined,false)}>New</button>
        <button role="menuitem" disabled={pickedRows.length!==1} onClick={()=>addVariable(current,true)}>Copy</button>
        <button role="menuitem" onClick={()=>{
          remove(pickedRows.map(r=>r.id));setPicked([]);anchor.current=undefined;
          setQuery("");highlight.show();
        }}>Delete</button>
        <button role="menuitem" disabled={pickedRows.length!==1}
          onClick={()=>setEditor({kind:"Properties",row:current})}>Properties</button>
      </div>
    </>}
    <div className="var-head"><strong>Variables</strong>
      <span className="var-help" title="Select your *.elf file in the Options->Acqusition Settings to import or update the variables.">?</span>
    </div>
    <div className="var-actions">
      <button onClick={()=>addVariable(undefined,false)}>Add variable</button>
      <SymbolImport ref={symbols} project={project} refreshOnElf={refreshOnElf} stopOnElf={stopOnElf} onElfChange={onElfChange}
        commit={changes=>{
        patch(changes);setPicked([]);anchor.current=undefined;setPage(0);setQuery("");
      }}/>
    </div>
    <label className="var-search">search
      <input type="search" aria-label="search" value={query}
        onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
    </label>
    <div className="variable-scroller"><table className="mcu-table"><thead><tr>
      <th>Name</th><th>Address</th><th>Type</th>
    </tr></thead><tbody>
    {shown.slice(start,start+50).map(item=>
      <tr key={item.id} data-picked={selected.has(item.id)} data-highlight={highlight.id===item.id}
        aria-selected={selected.has(item.id)}
        onMouseEnter={()=>highlight.show(item.id)} onMouseLeave={()=>highlight.show()}
        onClick={e=>{if (!(e.target instanceof HTMLInputElement)) choose(item,e);}}
        onContextMenu={e=>{
          e.preventDefault();
          if (!selected.has(item.id)) {setPicked([item.id]);anchor.current=item.id;}
          setMenu({x:Math.max(0,Math.min(e.clientX,window.innerWidth-190)),
            y:Math.max(0,Math.min(e.clientY,window.innerHeight-160))});
        }}
        onDragOver={e=>{if(draggedChannel.current) {e.preventDefault();e.dataTransfer.dropEffect="move";}}}
        onDrop={e=>{
          e.preventDefault();
          const drag=draggedChannel.current;
          draggedChannel.current=null;
          if(!drag) return;
          patch({order:moveVariables(rows.map(r=>r.id),drag.ids,item.id)});
        }}>
        <td onDoubleClick={event=>{
          if (!(event.target instanceof HTMLInputElement)) setEditor({kind:"Properties",row:item});
        }}><span className="mcu-name">
          <input type="color" aria-label={"color "+item.name} value={item.color}
            onClick={e=>e.stopPropagation()}
            onChange={e=>edit([item.id],{color:e.target.value})}/>
          <button draggable title={item.original+" · "+item.unit} onDragStart={e=>{
            e.dataTransfer.setData("text/plain",item.id);e.dataTransfer.effectAllowed="copyMove";draggedChannel.current={
              source:item.id, ids:selected.has(item.id)?pickedRows.map(r=>r.id):[item.id]
            };
          }} onDragEnd={()=>{draggedChannel.current=null;}} onClick={e=>{
            e.stopPropagation();
            choose(item,e);
          }}>{item.name}</button>{item.config.favorite?"★":""}</span></td>
        <td className={address(item)==="NOT FOUND!" ? "mcu-missing" : undefined}>{address(item)}</td>
        <td>{item.type}</td>
      </tr>)}
    </tbody></table></div>
    {shown.length>50 && <div><button disabled={!start} onClick={()=>setPage(start/50-1)}>Previous</button>
      {start+1} / {shown.length}<button disabled={start+50>=shown.length} onClick={()=>setPage(start/50+1)}>Next</button></div>}
    </fieldset>
  </section>;
}
