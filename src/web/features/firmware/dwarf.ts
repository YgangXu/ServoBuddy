/** DWARF types for offline *.elf import. Matches MCUViewer 1.1.0 GDB ptype names. */

export interface DebugSymbol {name:string; address:string; size:number; type:string}

const trivial: Record<string, string> = {
  _Bool: "uint8_t", bool: "uint8_t", "unsigned char": "uint8_t", "unsigned 8-bit": "uint8_t",
  char: "int8_t", "signed char": "int8_t", "signed 8-bit": "int8_t",
  "unsigned short": "uint16_t", "unsigned 16-bit": "uint16_t", "unsigned short int": "uint16_t", "short unsigned int": "uint16_t",
  short: "int16_t", "short int": "int16_t", "signed short": "int16_t", "signed 16-bit": "int16_t",
  "signed short int": "int16_t", "short signed int": "int16_t",
  "unsigned int": "uint32_t", "unsigned long": "uint32_t", "unsigned 32-bit": "uint32_t",
  "unsigned long int": "uint32_t", "long unsigned int": "uint32_t",
  int: "int32_t", long: "int32_t", "long int": "int32_t", "signed int": "int32_t", "signed long": "int32_t",
  "signed 32-bit": "int32_t", "signed long int": "int32_t", "long signed int": "int32_t",
  float: "float",
};

const typeSize: Record<string, number> = {
  uint8_t: 1, int8_t: 1, uint16_t: 2, int16_t: 2, uint32_t: 4, int32_t: 4, float: 4,
};

interface Die {
  offset: number;
  tag: number;
  attrs: Map<number, Attr>;
  children: Die[];
}

interface Attr {form: number; value: number | string | Uint8Array | boolean}

interface Unit {
  start: number;
  addrSize: number;
  dies: Map<number, Die>;
}

const TAG = {compile: 0x11, member: 0x0d, structure: 0x13, variable: 0x34, base: 0x24,
  typedef: 0x16, constant: 0x26, volatile: 0x35, restrict: 0x37, enumeration: 0x04,
  class: 0x02, union: 0x17, pointer: 0x0f, array: 0x01};
const AT = {name: 0x03, location: 0x02, type: 0x49, byteSize: 0x0b, encoding: 0x3e,
  member: 0x38, sibling: 0x01, specification: 0x47, abstract: 0x31};

export function readDebugSymbols(buffer: ArrayBuffer, symbols: readonly {name:string; address:string; size:number}[]): DebugSymbol[] {
  try {
    return collect(buffer, symbols);
  } catch {
    return [];
  }
}

function collect(buffer: ArrayBuffer, symbols: readonly {name:string; address:string; size:number}[]): DebugSymbol[] {
  const sections = namedSections(buffer);
  const info = sections.get(".debug_info");
  const abbrev = sections.get(".debug_abbrev");
  if (!info || !abbrev) return [];
  const units = readUnits(buffer, info, abbrev, sections);
  const byName = new Map(symbols.map(item => [item.name, item]));
  const found = new Map<string, DebugSymbol>();
  for (const unit of units) {
    for (const die of unit.dies.values()) {
      if (die.tag !== TAG.variable) continue;
      const name = text(die, AT.name) || referencedName(unit, die);
      if (!name || name.length > 256) continue;
      const address = variableAddress(unit, die) ?? addressOf(byName.get(name)?.address);
      if (address == null) continue;
      emit(unit, die, name, address, found, 0);
    }
  }
  return [...found.values()];
}

function emit(unit: Unit, die: Die, name: string, address: number, found: Map<string, DebugSymbol>, depth: number) {
  if (depth > 8 || name.length >= 100 || found.size >= 2000) return;
  const typeDie = resolve(unit, die);
  if (!typeDie) return;
  const mapped = trivialType(unit, typeDie);
  if (mapped) {
    const key = name + "@" + address.toString(16);
    if (!found.has(key)) found.set(key, {name, address: "0x" + address.toString(16), size: typeSize[mapped], type: mapped});
    return;
  }
  if (typeDie.tag !== TAG.structure && typeDie.tag !== TAG.class && typeDie.tag !== TAG.union) return;
  for (const member of typeDie.children) {
    if (member.tag !== TAG.member) continue;
    const field = text(member, AT.name);
    if (!field || field === "const" || field.startsWith("*")) continue;
    const offset = memberOffset(member);
    if (offset == null) continue;
    emit(unit, member, name + "." + field, address + offset, found, depth + 1);
  }
}

function trivialType(unit: Unit, die: Die): string | undefined {
  if (die.tag === TAG.enumeration) return "int32_t";
  if (die.tag !== TAG.base) return undefined;
  const name = strip(text(die, AT.name) || "");
  if (trivial[name]) return trivial[name];
  const size = number(die, AT.byteSize) ?? 0;
  const encoding = number(die, AT.encoding) ?? 0;
  if (encoding === 4 && size === 4) return "float";
  if (encoding === 2 && size === 1) return "uint8_t";
  if ((encoding === 5 || encoding === 6) && size === 1) return "int8_t";
  if (encoding === 7 && size === 2) return "uint16_t";
  if (encoding === 5 && size === 2) return "int16_t";
  if (encoding === 7 && size === 4) return "uint32_t";
  if (encoding === 5 && size === 4) return "int32_t";
  return undefined;
}

function strip(name: string) {
  let line = name;
  if (line.startsWith("volatile ")) line = line.slice(9);
  if (line.startsWith("const ")) line = line.slice(6);
  if (line.startsWith("static const ")) line = line.slice(13);
  return line;
}

function resolve(unit: Unit, die: Die, seen = 0): Die | undefined {
  if (seen > 16) return undefined;
  const typeRef = die.attrs.get(AT.type);
  if (!typeRef) {
    const spec = refOf(unit, die.attrs.get(AT.specification) ?? die.attrs.get(AT.abstract));
    return spec ? resolve(unit, spec, seen + 1) : undefined;
  }
  const target = refOf(unit, typeRef);
  if (!target) return undefined;
  if (target.tag === TAG.typedef || target.tag === TAG.constant || target.tag === TAG.volatile || target.tag === TAG.restrict)
    return resolve(unit, target, seen + 1);
  return target;
}

function referencedName(unit: Unit, die: Die) {
  const spec = refOf(unit, die.attrs.get(AT.specification) ?? die.attrs.get(AT.abstract));
  return spec ? text(spec, AT.name) : "";
}

function variableAddress(unit: Unit, die: Die): number | undefined {
  const location = die.attrs.get(AT.location) ?? refOf(unit, die.attrs.get(AT.specification))?.attrs.get(AT.location);
  if (!location || !(location.value instanceof Uint8Array) || location.value.length < 1) return undefined;
  if (location.value[0] !== 0x03 || location.value.length < 1 + unit.addrSize) return undefined;
  return readAddress(location.value, 1, unit.addrSize);
}

function memberOffset(die: Die): number | undefined {
  const attr = die.attrs.get(AT.member);
  if (!attr) return 0;
  if (typeof attr.value === "number") return attr.value;
  if (attr.value instanceof Uint8Array && attr.value[0] === 0x23) return ulebBytes(attr.value, 1).value;
  return undefined;
}

function addressOf(textAddress?: string) {
  if (!textAddress) return undefined;
  const value = Number.parseInt(textAddress.replace(/^0x/i, ""), 16);
  return Number.isFinite(value) ? value : undefined;
}

function text(die: Die, attr: number) {
  const value = die.attrs.get(attr)?.value;
  return typeof value === "string" ? value : "";
}
function number(die: Die, attr: number) {
  const value = die.attrs.get(attr)?.value;
  return typeof value === "number" ? value : undefined;
}
function refOf(unit: Unit, attr?: Attr) {
  return attr && typeof attr.value === "number" ? unit.dies.get(attr.value) : undefined;
}

function namedSections(buffer: ArrayBuffer) {
  const d = new DataView(buffer);
  const wide = d.getUint8(4) === 2, le = d.getUint8(5) === 1;
  const u16 = (n: number) => d.getUint16(n, le);
  const u32 = (n: number) => d.getUint32(n, le);
  const word = (n: number) => wide ? Number(d.getBigUint64(n, le)) : u32(n);
  const base = word(wide ? 40 : 32), entry = u16(wide ? 58 : 46), count = u16(wide ? 60 : 48);
  const names = u16(wide ? 62 : 50);
  const sections = new Map<string, {offset: number; size: number}>();
  if (!count || names >= count || base + count * entry > buffer.byteLength) return sections;
  const nameHead = base + names * entry;
  const nameOff = word(nameHead + (wide ? 24 : 16)), nameSize = word(nameHead + (wide ? 32 : 20));
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    const p = base + i * entry;
    const index = u32(p);
    const offset = word(p + (wide ? 24 : 16)), size = word(p + (wide ? 32 : 20));
    if (offset + size > buffer.byteLength || index >= nameSize) continue;
    let end = index;
    while (end < nameSize && d.getUint8(nameOff + end)) end++;
    const name = decoder.decode(new Uint8Array(buffer, nameOff + index, end - index));
    if (name) sections.set(name, {offset, size});
  }
  return sections;
}

function readUnits(buffer: ArrayBuffer, info: {offset: number; size: number}, abbrev: {offset: number; size: number}, sections: Map<string, {offset: number; size: number}>) {
  const d = new DataView(buffer);
  const le = d.getUint8(5) === 1;
  const units: Unit[] = [];
  let at = info.offset;
  const end = info.offset + info.size;
  let budget = 200000;
  while (at + 11 <= end && units.length < 4096) {
    const start = at;
    let length = d.getUint32(at, le); at += 4;
    let dwarf64 = false;
    if (length === 0xffffffff) { length = Number(d.getBigUint64(at, le)); at += 8; dwarf64 = true; }
    if (length < 7 || at + length > end) break;
    const unitEnd = at + length;
    const version = d.getUint16(at, le); at += 2;
    let addrSize = 4;
    let abbrevOff = 0;
    if (version >= 5) { at += 1; addrSize = d.getUint8(at); at += 1; abbrevOff = dwarf64 ? Number(d.getBigUint64(at, le)) : d.getUint32(at, le); at += dwarf64 ? 8 : 4; }
    else { abbrevOff = dwarf64 ? Number(d.getBigUint64(at, le)) : d.getUint32(at, le); at += dwarf64 ? 8 : 4; addrSize = d.getUint8(at); at += 1; }
    const abbrevs = readAbbrevs(d, abbrev.offset + abbrevOff, abbrev.offset + abbrev.size, le);
    const dies = new Map<number, Die>();
    const unit: Unit = {start, addrSize, dies};
    const ctx = {d, le, buffer, sections, dwarf64, addrSize, version, budget: () => --budget >= 0};
    const roots = readDies(ctx, abbrevs, at, unitEnd, start, dies);
    void roots;
    units.push(unit);
    at = unitEnd;
  }
  return units;
}

function readAbbrevs(d: DataView, at: number, end: number, le: boolean) {
  const map = new Map<number, {tag: number; children: boolean; attrs: {attr: number; form: number; implicit?: number}[]}>();
  let pos = at;
  while (pos < end) {
    const code = uleb(d, pos, end); pos = code.next;
    if (!code.value) break;
    const tag = uleb(d, pos, end); pos = tag.next;
    const children = d.getUint8(pos++) === 1;
    const attrs: {attr: number; form: number; implicit?: number}[] = [];
    while (pos < end) {
      const attr = uleb(d, pos, end); pos = attr.next;
      const form = uleb(d, pos, end); pos = form.next;
      if (!attr.value && !form.value) break;
      let implicit: number | undefined;
      if (form.value === 0x21) { const next = sleb(d, pos, end); implicit = next.value; pos = next.next; }
      attrs.push({attr: attr.value, form: form.value, implicit});
    }
    map.set(code.value, {tag: tag.value, children, attrs});
  }
  void le;
  return map;
}

interface Ctx {
  d: DataView; le: boolean; buffer: ArrayBuffer; sections: Map<string, {offset: number; size: number}>;
  dwarf64: boolean; addrSize: number; version: number; budget: () => boolean;
}

function readDies(ctx: Ctx, abbrevs: Map<number, {tag: number; children: boolean; attrs: {attr: number; form: number; implicit?: number}[]}>, at: number, end: number, cu: number, dies: Map<number, Die>) {
  const roots: Die[] = [];
  const stack: Die[] = [];
  let pos = at;
  while (pos < end && ctx.budget()) {
    const offset = pos;
    const code = uleb(ctx.d, pos, end); pos = code.next;
    if (!code.value) { stack.pop(); continue; }
    const abbrev = abbrevs.get(code.value);
    if (!abbrev) break;
    const die: Die = {offset, tag: abbrev.tag, attrs: new Map(), children: []};
    for (const spec of abbrev.attrs) {
      const read = readForm(ctx, spec.form, pos, end, cu, spec.implicit);
      pos = read.next;
      die.attrs.set(spec.attr, {form: spec.form, value: read.value});
    }
    dies.set(offset, die);
    if (stack.length) stack[stack.length - 1].children.push(die);
    else roots.push(die);
    if (abbrev.children) stack.push(die);
  }
  return roots;
}

function readForm(ctx: Ctx, form: number, at: number, end: number, cu: number, implicit?: number): {next: number; value: number | string | Uint8Array | boolean} {
  const {d, le} = ctx;
  const need = (n: number) => { if (at + n > end) throw new Error("dwarf"); };
  if (form === 0x21) return {next: at, value: implicit ?? 0};
  if (form === 0x19) return {next: at, value: true};
  if (form === 0x01) { need(ctx.addrSize); return {next: at + ctx.addrSize, value: readAddress(new Uint8Array(ctx.buffer, at, ctx.addrSize), 0, ctx.addrSize)}; }
  if (form === 0x0b || form === 0x0c || form === 0x11 || form === 0x25 || form === 0x29) { need(1); return {next: at + 1, value: form === 0x11 ? cu + d.getUint8(at) : d.getUint8(at)}; }
  if (form === 0x05 || form === 0x12 || form === 0x26) { need(2); const value = d.getUint16(at, le); return {next: at + 2, value: form === 0x12 ? cu + value : value}; }
  if (form === 0x06 || form === 0x0e || form === 0x17 || form === 0x1f || (form === 0x13 && !ctx.dwarf64) || (form === 0x10 && !ctx.dwarf64)) {
    need(4); const value = d.getUint32(at, le);
    if (form === 0x0e) return {next: at + 4, value: stringAt(ctx, ".debug_str", value)};
    if (form === 0x1f) return {next: at + 4, value: stringAt(ctx, ".debug_line_str", value)};
    if (form === 0x13) return {next: at + 4, value: cu + value};
    return {next: at + 4, value};
  }
  if (form === 0x07 || form === 0x14 || ((form === 0x0e || form === 0x10 || form === 0x13 || form === 0x17) && ctx.dwarf64)) {
    need(8); const value = Number(d.getBigUint64(at, le));
    if (form === 0x0e) return {next: at + 8, value: stringAt(ctx, ".debug_str", value)};
    if (form === 0x13) return {next: at + 8, value: cu + value};
    return {next: at + 8, value};
  }
  if (form === 0x08) {
    let next = at; while (next < end && d.getUint8(next)) next++;
    return {next: next + 1, value: new TextDecoder().decode(new Uint8Array(ctx.buffer, at, next - at))};
  }
  if (form === 0x0a || form === 0x18 || form === 0x09 || form === 0x03 || form === 0x04) {
    let length = 0, next = at;
    if (form === 0x0a) { need(1); length = d.getUint8(at); next = at + 1; }
    else if (form === 0x03) { need(2); length = d.getUint16(at, le); next = at + 2; }
    else if (form === 0x04) { need(4); length = d.getUint32(at, le); next = at + 4; }
    else { const parsed = uleb(d, at, end); length = parsed.value; next = parsed.next; }
    need(next - at + length);
    return {next: next + length, value: new Uint8Array(ctx.buffer, next, length)};
  }
  if (form === 0x0f || form === 0x15 || form === 0x1a || form === 0x1b || form === 0x16) {
    if (form === 0x16) { const inner = uleb(d, at, end); return readForm(ctx, inner.value, inner.next, end, cu); }
    const parsed = uleb(d, at, end);
    if (form === 0x15) return {next: parsed.next, value: cu + parsed.value};
    if (form === 0x1a) return {next: parsed.next, value: stringIndex(ctx, parsed.value)};
    return {next: parsed.next, value: parsed.value};
  }
  if (form === 0x0d) { const parsed = sleb(d, at, end); return {next: parsed.next, value: parsed.value}; }
  if (form === 0x1e) { need(16); return {next: at + 16, value: 0}; }
  if (form >= 0x27 && form <= 0x2c) {
    const width = form === 0x27 || form === 0x2a ? 2 : form === 0x28 || form === 0x2b ? 3 : form === 0x2c ? 4 : 1;
    need(width);
    let value = 0; for (let i = 0; i < width; i++) value |= d.getUint8(at + i) << (8 * i);
    if (form <= 0x28) return {next: at + width, value: stringIndex(ctx, value)};
    return {next: at + width, value};
  }
  throw new Error("dwarf form");
}

function stringAt(ctx: Ctx, section: string, offset: number) {
  const area = ctx.sections.get(section);
  if (!area || offset >= area.size) return "";
  let end = offset;
  while (end < area.size && ctx.d.getUint8(area.offset + end)) end++;
  return new TextDecoder().decode(new Uint8Array(ctx.buffer, area.offset + offset, end - offset));
}

function stringIndex(ctx: Ctx, index: number) {
  const offsets = ctx.sections.get(".debug_str_offsets");
  if (!offsets) return "";
  const base = ctx.version >= 5 ? 8 : 0;
  const at = offsets.offset + base + index * 4;
  if (at + 4 > offsets.offset + offsets.size) return "";
  return stringAt(ctx, ".debug_str", ctx.d.getUint32(at, ctx.le));
}

function readAddress(bytes: Uint8Array, at: number, size: number) {
  let value = 0;
  for (let i = 0; i < size; i++) value += bytes[at + i] * 2 ** (8 * i);
  return value;
}

function uleb(d: DataView, at: number, end: number) {
  let value = 0, shift = 0, pos = at;
  while (pos < end) {
    const byte = d.getUint8(pos++);
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return {value, next: pos};
    shift += 7;
    if (shift > 35) break;
  }
  throw new Error("uleb");
}
function sleb(d: DataView, at: number, end: number) {
  let value = 0, shift = 0, pos = at, byte = 0;
  while (pos < end) {
    byte = d.getUint8(pos++);
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if ((byte & 0x80) === 0) break;
  }
  if (shift < 32 && (byte & 0x40)) value -= 2 ** shift;
  return {value, next: pos};
}
function ulebBytes(bytes: Uint8Array, at: number) {
  let value = 0, shift = 0, pos = at;
  while (pos < bytes.length) {
    const byte = bytes[pos++];
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return {value, next: pos};
    shift += 7;
  }
  return {value, next: pos};
}
