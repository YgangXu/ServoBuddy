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

export function variableRows(monitor:LiveMonitor, project:Project) {
  const order=new Map(project.order.map((id,i)=>[id,i]));
  const rows=[
    ...monitor.variables.map(v=>({...v,address:"—",type:"f32",offline:false})),
    ...project.symbols.map(s=>({id:"elf:"+s.address+":"+s.name,name:s.name,unit:"",source:"ELF",
      address:s.address,type:s.size+" B",offline:true})),
  ];
  return rows.map((item,i)=>{
    const config=project.variables[item.id] ?? {};
    return {...item,original:item.name,name:config.alias||item.name,unit:config.unit??item.unit,
      color:config.color||COLORS[i%COLORS.length],config};
  }).sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
}
export type VariableRow=ReturnType<typeof variableRows>[number];
