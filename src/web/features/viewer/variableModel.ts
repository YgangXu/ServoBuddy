import {symbolId} from "./symbolUpdate";
import {sizeType, typeSize} from "./postprocess";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import type {Project,VariableConfig} from "./project";
import {COLORS} from "@/services/api/samples";
export {formatValue} from "./formatValue";

export function sourceRows(monitor:LiveMonitor, project:Project) {
  const live = new Set(monitor.variables.map(item => item.id));
  const rows=[
    ...monitor.variables.map(v=>({
      ...v,
      address:v.address || "—",
      type:v.type || "float",
      offline:false,
      found:Boolean(v.address),
    })),
    ...project.symbols.filter(s=>!live.has(symbolId(s))).map(s=>({id:symbolId(s),name:s.name,unit:"",source:"ELF",
      address:s.address,type:s.type || sizeType(s.size),offline:true,found:s.found!==false})),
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
      address:"—",type:"—",offline:true,found:false,
    });
  }
  return rows.map((item,i)=>{
    const config=project.variables[item.id] ?? {};
    const address = config.address || item.address;
    return {...item,original:item.name,name:config.alias||item.name,unit:config.unit??item.unit,
      address, type:config.baseType || item.type, found:item.found!==false,
      color:config.color||COLORS[i%COLORS.length],config};
  }).filter(item=>!item.config.removed).sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
}
export type VariableRow=ReturnType<typeof variableRows>[number];

export function probeSampleVars(rows: readonly VariableRow[]) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const chosen = new Map<string, {id:string; name:string; address:string; size:number; type:string}>();
  const consider = (row: VariableRow) => {
    const address = foundAddress(row);
    if (!/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(address)) return;
    const source = byId.get(row.sourceId) ?? row;
    if (chosen.has(source.id) || source.id.includes(",")) return;
    chosen.set(source.id, {
      id: source.id, name: source.name, address, size: typeSize(source.type), type: source.type,
    });
  };
  for (const row of rows) consider(row);
  for (const row of rows) {
    const base = row.config.base;
    if (!base || base === "1") continue;
    const target = rows.find(item => item.name === base || item.id === base || item.original === base);
    if (target) consider(target);
  }
  return [...chosen.values()];
}

export function foundAddress(item: {address:string; found?:boolean; config?: VariableConfig}) {
  if (item.config?.updateFromElf === false) {
    if (item.config.address) return item.config.address;
    if (item.address && item.address !== "—" && item.address !== "NOT FOUND!") return item.address;
    return "0x0";
  }
  if (item.found === false || !item.address || item.address === "—" || item.address === "NOT FOUND!") return "NOT FOUND!";
  return item.address;
}
