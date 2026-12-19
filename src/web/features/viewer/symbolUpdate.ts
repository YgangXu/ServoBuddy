import type {Project,SymbolInfo} from "./project";

export const symbolId = (s:SymbolInfo) => "elf:"+s.address+":"+s.name;
export type SymbolChange = {before?:SymbolInfo; after?:SymbolInfo; reason:string; allowed:boolean};

function groupNames(symbols:SymbolInfo[]) {
  const groups = new Map<string,SymbolInfo[]>();
  for (const s of symbols) {
    const group = groups.get(s.name) ?? [];
    group.push(s);
    groups.set(s.name,group);
  }
  return groups;
}

export function planSymbols(project:Project, incoming:SymbolInfo[], update:boolean, truncated:boolean):SymbolChange[] {
  const previous = new Map(project.symbols.map(s=>[symbolId(s),s]));
  if (!update) return incoming.map(after=>{
    const exists = previous.has(symbolId(after));
    return {after,allowed:!exists,reason:exists?"already imported":"added"};
  });
  const old = groupNames(project.symbols), next = groupNames(incoming);
  return project.symbols.map(before=>{
    const matches = next.get(before.name) ?? [];
    let after = matches.find(s=>s.address===before.address) ?? (matches.length===1 ? matches[0] : undefined);
    let reason = "address changed";
    if (truncated) reason="symbol table incomplete";
    else if (!matches.length) {
      reason="missing";
      after={...before,found:false};
    }
    else if (matches.length!==1 || old.get(before.name)?.length!==1) reason="duplicate name";
    else if (!after || after.size!==before.size) reason="size changed";
    else if (after.address===before.address && (after.type||"")===(before.type||"") && after.size===before.size && before.found!==false) reason="unchanged";
    else if (after.address===before.address) reason="type changed";
    else if (Object.hasOwn(project.variables,symbolId(after))) reason="target already configured";
    return {before,after,reason,allowed:reason==="address changed" || reason==="type changed" || reason==="missing"};
  });
}

// Only explicitly confirmed offline metadata moves. Never change the monitor channel catalog.
export function applySymbols(project:Project, changes:SymbolChange[]): Partial<Project> {
  const additions:SymbolInfo[]=[];
  const moved=new Map<string,SymbolInfo>();
  for (const item of changes) {
    if (!item.allowed || !item.after) continue;
    if (item.before) moved.set(symbolId(item.before),item.after);
    else additions.push(item.after);
  }
  const frozen = (id:string) => project.variables[id]?.updateFromElf === false;
  const symbols=project.symbols.flatMap(s=>{
    const next=moved.get(symbolId(s));
    if (next && frozen(symbolId(s))) return symbolId(next)===symbolId(s) ? [s] : [s, next];
    return [next ?? s];
  }).concat(additions);
  if (symbols.length>2000) throw new Error("A project can store at most 2000 symbols. Reduce the selection.");
  if (new Set(symbols.map(symbolId)).size!==symbols.length) throw new Error("Duplicate symbols; the update was not applied.");
  function mapped(id:string) {
    if (frozen(id)) return id;
    const replacement=moved.get(id);
    return replacement ? symbolId(replacement) : id;
  }
  const variables=Object.fromEntries(Object.entries(project.variables).map(([id,config])=>[
    mapped(id),config.sourceId ? {...config,sourceId:mapped(config.sourceId)} : config
  ]));
  return {symbols,variables,order:Array.from(new Set(project.order.map(mapped)))};
}
