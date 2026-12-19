import {readDebugSymbols} from "./dwarf";

/** Offline symbol metadata only. No probe, memory reads or executable loading. */
export function readObjects(buffer:ArrayBuffer) {
  return inspectObjects(buffer).objects;
}

export function inspectObjects(buffer:ArrayBuffer) {
  const d=new DataView(buffer);
  function check(ok:boolean) { if(!ok) throw new Error("ELF 格式错误或超出解析限制"); }
  check(d.byteLength>=52 && d.byteLength<=64*1024*1024 && d.getUint32(0)===0x7f454c46);
  const wide=d.getUint8(4)===2, le=d.getUint8(5)===1;
  check((wide || d.getUint8(4)===1) && (le || d.getUint8(5)===2) && (!wide || d.byteLength>=64));
  const u16=(n:number)=>d.getUint16(n,le);
  const u32=(n:number)=>d.getUint32(n,le);
  const word=(n:number)=>wide?Number(d.getBigUint64(n,le)):u32(n);
  const base=word(wide?40:32), entry=u16(wide?58:46), count=u16(wide?60:48);
  check(entry>=(wide?64:40) && count>0 && base+count*entry<=buffer.byteLength);
  function section(i:number) {
    check(i<count);
    const p=base+i*entry;
    return {type:u32(p+4), offset:word(p+(wide?24:16)), size:word(p+(wide?32:20)),
      link:u32(p+(wide?40:24)), stride:word(p+(wide?56:36))};
  }
  const decoder=new TextDecoder();
  const seen=new Set<string>();
  const objects:{name:string; address:string; size:number}[]=[];
  let budget=500000;
  for(let i=0;i<count;i++) {
    const tab=section(i);
    if(tab.type!==2 && tab.type!==11) continue;
    const strings=section(tab.link);
    check(strings.type===3 && strings.offset+strings.size<=buffer.byteLength &&
      tab.offset+tab.size<=buffer.byteLength && tab.stride>=(wide?24:16) && tab.size%tab.stride===0);
    for(let p=tab.offset;p<tab.offset+tab.size;p+=tab.stride) {
      check(--budget>=0);
      const index=u16(p+(wide?6:14));
      if((d.getUint8(p+(wide?4:12))&15)!==1 || !index || index>=count) continue;
      const at=u32(p);
      check(at<strings.size);
      let end=at;
      while(end<strings.size && end-at<=256 && d.getUint8(strings.offset+end)) end++;
      if(end===at || end===strings.size || end-at>256) continue;
      const name=decoder.decode(new Uint8Array(buffer,strings.offset+at,end-at));
      const address="0x"+(wide?d.getBigUint64(p+8,le):u32(p+4)).toString(16);
      const size=word(p+(wide?16:8));
      if(!Number.isSafeInteger(size) || !name || seen.has(address+":"+name)) continue;
      seen.add(address+":"+name);
      if(objects.length>=2000) return {objects,truncated:true};
      objects.push({name,address,size});
    }
  }
  if(!objects.length) throw new Error("未找到已定义的对象符号，请使用含符号表的 ELF");
  const known=new Map(objects.map(item=>[item.name,item]));
  for (const item of readDebugSymbols(buffer, objects)) {
    const current=known.get(item.name);
    if (current) { current.size=item.size; (current as {type?:string}).type=item.type; }
    else if (objects.length<2000) { objects.push(item); known.set(item.name,item); }
    else return {objects,truncated:true};
  }
  return {objects,truncated:false};
}
