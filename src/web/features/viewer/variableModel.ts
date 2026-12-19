import {symbolId} from "./symbolUpdate";
import {sizeType} from "./postprocess";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {Project,VariableConfig} from "./project";
import {COLORS} from "@/services/api/samples";

export function formatValue(value:number, config:VariableConfig) {
  if(!Number.isFinite(value)) return "—";
  if(config.format==="hex" || config.format==="bin") {
    const n=Math.trunc(value);
    return (n<0?"-":"")+(config.format==="hex"?"0x":"0b")+Math.abs(n).toString(config.format==="hex"?16:2).toUpperCase();
  }
  return value.toFixed(config.precision??3);
}

export function sourceRows(monitor:LiveMonitor, project:Project) {

  const rows=[
    ...monitor.variables.map(v=>({...v,address:"—",type:"float",offline:false})),
    ...project.symbols.map(s=>({id:symbolId(s),name:s.name,unit:"",source:"ELF",
      address:s.address,type:sizeType(s.size),offline:true})),
  ];
  return rows;
}
export type SourceRow = ReturnType<typeof sourceRows>[number];

export function variableRows(sources: SourceRow[], project:Project) {
  const order=new Map(project.order.map((id,i)=>[id,i]));
  const catalog=new Map(sources.map(row=>[row.id,row]));
  const rows=sources.map(item=>({...item,sourceId:item.id}));
  for (const [id,config] of Object.entries(project.variables)) {
    if (!config.sourceId) continue;
    const source=catalog.get(config.sourceId);
    rows.push(source ? {...source,id,sourceId:source.id} : {
      id,sourceId:config.sourceId,name:config.sourceId,unit:"",source:"Unavailable",
      address:"—",type:"—",offline:true,
    });
  }
  return rows.map((item,i)=>{
    const config=project.variables[item.id] ?? {};
    const address = config.address || item.address;
    return {...item,original:item.name,name:config.alias||item.name,unit:config.unit??item.unit,
      address, type:config.baseType || item.type,
      color:config.color||COLORS[i%COLORS.length],config};
  }).filter(item=>!item.config.removed).sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
}
export type VariableRow=ReturnType<typeof variableRows>[number];
