import {initialPlotTree, selectGroup, type PlotTree} from "./plotTree";

export interface VariableConfig {
  sourceId?: string; removed?: boolean;
  alias?: string; unit?: string; color?: string; precision?: number;
  format?: "dec" | "hex" | "bin"; favorite?: boolean; group?: string; hidden?: boolean;
  trackedName?: string; updateFromElf?: boolean; address?: string; baseType?: string;
  shift?: number; mask?: string; highLevel?: "-" | "signed fixed point" | "unsigned fixed point";
  fractionalBits?: number; base?: string;
}
export interface Acquisition {
  sampleHz: number; maxPoints: number; maxViewPoints: number;
  refreshOnElf: boolean; stopOnElf: boolean;
  probe: "STLINK" | "JLINK"; probeSerial: string; swdKHz: number;
  targetName: string; probeMode: "NORMAL" | "HSS";
  logToFile: boolean; logDirectory: string; gdbCommand: string;
}
export interface SymbolInfo {name:string; address:string; size:number; type?:string; found?:boolean}
export interface TraceChannel {
  alias: string; domain: "analog" | "digital"; type: string; visible: boolean;
}
export interface TraceSettings {
  coreKHz: number; prescaler: number; triggerChannel: number; triggerLevel: number; shouldReset: boolean;
  maxPoints: number; viewportPercent: number; timeout: number;
  probe: "STLINK" | "JLINK"; probeSerial: string; swdKHz: number; targetName: string;
  logToFile: boolean; logDirectory: string; channels: TraceChannel[];
}
export interface Project {
  version:1; name:string; tree:PlotTree; layout:string; linked:boolean; refreshMs:number;
  trigger:{channel:string; edge:"rising"|"falling"; level:string; post:number};
  variables:Record<string,VariableConfig>; order:string[]; symbols:SymbolInfo[]; elfName:string; elfPath:string;
  fileKind:"json" | "cfg";
  acquisition: Acquisition; trace: TraceSettings;
}
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];
export function defaultTrace(): TraceSettings {
  return {
    coreKHz: 160000, prescaler: 10, triggerChannel: -1, triggerLevel: 0.9, shouldReset: false,
    maxPoints: 10000, viewportPercent: 10, timeout: 2,
    probe: "STLINK", probeSerial: "", swdKHz: 10000, targetName: "",
    logToFile: false, logDirectory: "logs",
    channels: Array.from({length: 10}, (_, index) => ({
      alias: "CH" + index, domain: "digital", type: "uint32_t", visible: false,
    })),
  };
}
export function clampTrace(value: TraceSettings): TraceSettings {
  const channels = defaultTrace().channels.map((fallback, index) => {
    const channel = value.channels?.[index] ?? fallback;
    return {
      alias: String(channel.alias || fallback.alias).slice(0, 64),
      domain: channel.domain === "analog" ? "analog" as const : "digital" as const,
      type: TRACE_TYPES.includes(channel.type) ? channel.type : "uint32_t",
      visible: Boolean(channel.visible),
    };
  });
  const triggerChannel = Number.isInteger(value.triggerChannel) ? value.triggerChannel : -1;
  return {
    coreKHz: Math.max(1, Math.round(value.coreKHz) || 1),
    prescaler: Math.max(1, Math.round(value.prescaler) || 1),
    triggerChannel: triggerChannel >= -1 && triggerChannel <= 9 ? triggerChannel : -1,
    triggerLevel: Number.isFinite(value.triggerLevel) ? value.triggerLevel : 0.9,
    shouldReset: Boolean(value.shouldReset),
    maxPoints: Math.min(20000, Math.max(100, Math.round(value.maxPoints) || 100)),
    viewportPercent: Math.min(100, Math.max(1, Math.round(value.viewportPercent) || 1)),
    timeout: Math.min(999999, Math.max(1, Math.round(value.timeout) || 1)),
    probe: value.probe === "JLINK" ? "JLINK" : "STLINK",
    probeSerial: String(value.probeSerial || "").slice(0, 128),
    swdKHz: Math.max(1, Math.round(value.swdKHz) || 1),
    targetName: String(value.targetName || "").slice(0, 128),
    logToFile: Boolean(value.logToFile),
    logDirectory: String(value.logDirectory || "logs").slice(0, 512),
    channels,
  };
}
export function defaultAcquisition(): Acquisition {
  return {sampleHz:1000, maxPoints:2048, maxViewPoints:2048, refreshOnElf:false, stopOnElf:false,
    probe:"STLINK", probeSerial:"", swdKHz:100, targetName:"", probeMode:"NORMAL",
    logToFile:false, logDirectory:"", gdbCommand:"gdb"};
}
export function clampAcquisition(value: Acquisition): Acquisition {
  const sampleHz = Math.min(1_000_000, Math.max(1, Math.round(value.sampleHz) || 1));
  const maxPoints = Math.min(20_000, Math.max(100, Math.round(value.maxPoints) || 100));
  const maxViewPoints = Math.min(maxPoints, Math.max(100, Math.round(value.maxViewPoints) || 100));
  const swdKHz = Math.max(1, Math.round(value.swdKHz) || 1);
  return {...value, sampleHz, maxPoints, maxViewPoints, swdKHz,
    gdbCommand: value.gdbCommand.slice(0, 512) || "gdb",
    logDirectory: value.logDirectory.slice(0, 512),
    targetName: value.targetName.slice(0, 128),
    probeSerial: value.probeSerial.slice(0, 128)};
}
export function newProject(name = "Servo_Demo"): Project {
  return {version:1,name,tree:initialPlotTree(),layout:"stack",linked:false,refreshMs:100,
    trigger:{channel:"",edge:"rising",level:"0",post:256},variables:{},order:[],symbols:[],elfName:"",elfPath:"",fileKind:"json",
    acquisition:defaultAcquisition(), trace:defaultTrace()};
}

function requireValid(test: unknown): asserts test {
  if (!test) throw new Error("Project content is invalid; the current workspace is kept");
}
const str = (v:unknown) => typeof v === "string" && v.length <= 512;
const color = (s?:string) => s === undefined || (str(s) && /^#[a-f0-9]{6}$/i.test(s));
const flag = (v:unknown) => v === undefined || typeof v === "boolean";
const ids = (v:readonly string[]) => Array.isArray(v) && v.length <= 5000 && v.every(str) && new Set(v).size === v.length;
const range = (v?:number[]) => v === undefined || (Array.isArray(v) && v.length===2 &&
  v.every(Number.isFinite) && v[0]<v[1] && Number.isFinite(v[1]-v[0]));

// Construct a fresh root. Project files never supply executable callbacks or display buffers.
export function readProject(text:string): Project {
  requireValid(text.length <= 8000000);
  const p:Project = JSON.parse(text);
  if (p?.version !== 1) throw new Error("Unsupported project version; open a v1 config");
  requireValid(str(p.name) && p.name.trim() && ["stack","row","grid","free"].includes(p.layout));
  requireValid(typeof p.linked==="boolean" && [50,100,200,500].includes(p.refreshMs));
  const t = p.trigger;
  requireValid(t && str(t.channel) && ["rising","falling"].includes(t.edge) &&
    str(t.level) && Number.isFinite(Number(t.level)) && [0,128,256,512,1024].includes(t.post));
  requireValid(ids(p.order) && p.variables && typeof p.variables==="object" && !Array.isArray(p.variables));
  requireValid(Object.keys(p.variables).length <= 5000);
  for (const [id,v] of Object.entries(p.variables)) {
    requireValid(str(id) && v && typeof v==="object" && !Array.isArray(v) && color(v.color) &&
      [v.unit,v.alias,v.group].every(x=>x===undefined || str(x)) && flag(v.favorite) && flag(v.hidden));
    requireValid(flag(v.removed) && (v.sourceId === undefined ||
      (/^watch:[0-9a-f-]{36}$/i.test(id) && str(v.sourceId) && !!v.sourceId && !v.sourceId.startsWith("watch:"))));
    requireValid(v.precision===undefined || (Number.isInteger(v.precision) && v.precision>=0 && v.precision<=10));
    requireValid(v.format===undefined || ["bin","hex","dec"].includes(v.format));
    requireValid(v.trackedName===undefined || str(v.trackedName));
    requireValid(flag(v.updateFromElf));
    requireValid(v.address===undefined || (str(v.address) && (/^0x[0-9a-f]{1,16}$/i.test(v.address) || v.address==="")));
    requireValid(v.baseType===undefined || ["unknown","uint8_t","int8_t","uint16_t","int16_t","uint32_t","int32_t","float","f32"].includes(v.baseType));
    requireValid(v.shift===undefined || (Number.isInteger(v.shift) && v.shift>=0 && v.shift<=63));
    requireValid(v.mask===undefined || (str(v.mask) && /^0x[0-9a-f]{1,8}$/i.test(v.mask)));
    requireValid(v.highLevel===undefined || ["-","signed fixed point","unsigned fixed point"].includes(v.highLevel));
    requireValid(v.fractionalBits===undefined || (Number.isInteger(v.fractionalBits) && v.fractionalBits>=0 && v.fractionalBits<=63));
    requireValid(v.base===undefined || str(v.base));
  }
  const acquisition = p.acquisition ?? defaultAcquisition();
  const trace = p.trace ?? defaultTrace();
  requireValid(trace && typeof trace === "object" && Array.isArray(trace.channels) && trace.channels.length === 10);
  requireValid(Number.isInteger(trace.coreKHz) && trace.coreKHz >= 1);
  requireValid(Number.isInteger(trace.prescaler) && trace.prescaler >= 1);
  requireValid(Number.isInteger(trace.triggerChannel) && trace.triggerChannel >= -1 && trace.triggerChannel <= 9);
  requireValid(Number.isFinite(trace.triggerLevel) && typeof trace.shouldReset === "boolean");
  requireValid(Number.isInteger(trace.maxPoints) && trace.maxPoints >= 100 && trace.maxPoints <= 20000);
  requireValid(Number.isInteger(trace.viewportPercent) && trace.viewportPercent >= 1 && trace.viewportPercent <= 100);
  requireValid(Number.isInteger(trace.timeout) && trace.timeout >= 1 && trace.timeout <= 999999);
  requireValid(["STLINK", "JLINK"].includes(trace.probe) && str(trace.probeSerial));
  requireValid(Number.isInteger(trace.swdKHz) && trace.swdKHz >= 1 && str(trace.targetName));
  requireValid(typeof trace.logToFile === "boolean" && str(trace.logDirectory));
  requireValid(trace.channels.every(channel => channel && str(channel.alias) && ["analog", "digital"].includes(channel.domain)
    && TRACE_TYPES.includes(channel.type) && typeof channel.visible === "boolean"));
  requireValid(acquisition && Number.isInteger(acquisition.sampleHz) && acquisition.sampleHz>=1 && acquisition.sampleHz<=1_000_000);
  requireValid(Number.isInteger(acquisition.maxPoints) && acquisition.maxPoints>=100 && acquisition.maxPoints<=20_000);
  requireValid(Number.isInteger(acquisition.maxViewPoints) && acquisition.maxViewPoints>=100 && acquisition.maxViewPoints<=acquisition.maxPoints);
  requireValid(typeof acquisition.refreshOnElf==="boolean" && typeof acquisition.stopOnElf==="boolean");
  requireValid(["STLINK","JLINK"].includes(acquisition.probe) && str(acquisition.probeSerial));
  requireValid(Number.isInteger(acquisition.swdKHz) && acquisition.swdKHz>=1);
  requireValid(str(acquisition.targetName) && ["NORMAL","HSS"].includes(acquisition.probeMode));
  requireValid(typeof acquisition.logToFile==="boolean" && str(acquisition.logDirectory) && str(acquisition.gdbCommand));
  requireValid(Array.isArray(p.symbols) && p.symbols.length <= 2000 && p.symbols.every(s =>
    s && str(s.name) && str(s.address) && /^0x[0-9a-f]{1,16}$/i.test(s.address) && Number.isSafeInteger(s.size) && s.size>=0 &&
    (s.type===undefined || ["unknown","uint8_t","int8_t","uint16_t","int16_t","uint32_t","int32_t","float"].includes(s.type)) &&
    flag(s.found)));
  requireValid(p.elfName === undefined || str(p.elfName));
  requireValid(p.elfPath === undefined || str(p.elfPath));
  requireValid(p.fileKind === undefined || p.fileKind === "json" || p.fileKind === "cfg");
  const {groups,activeGroup,selectedPlot} = p.tree;
  requireValid(Array.isArray(groups) && groups.length <= 100 && ids(groups.map(g=>g.name)));
  const names = new Set<string>();
  const shared = new Map<string,string>();
  const pending = new Set<string>();
  for (const g of groups) {
    requireValid(g.name.trim() && Array.isArray(g.plots));
    requireValid(g.plots.length<=128 && ids(g.plots.map(plot=>plot.name)));
    for (const plot of g.plots) {
      requireValid(str(plot.name) && plot.name.trim() && (names.has(plot.name) || names.size<128));
      requireValid(plot.shared === undefined || plot.shared === true);
      if (plot.shared) {
        const definition=JSON.stringify([plot.seriesIds,plot.options]);
        if (names.has(plot.name)) {
          requireValid(shared.get(plot.name)===definition);
          pending.delete(plot.name);
        } else {
          shared.set(plot.name,definition);
          pending.add(plot.name);
        }
      } else requireValid(!names.has(plot.name));
      names.add(plot.name);
      requireValid(typeof plot.visible==="boolean" && (plot.seriesIds===null || ids(plot.seriesIds)));
      if (plot.position !== undefined) requireValid(Number.isInteger(plot.position) && plot.position >= 0 && plot.position < 128);
      for (const weight of [plot.stackWeight, plot.rowWeight]) {
        if (weight !== undefined) requireValid(Number.isFinite(weight) && weight > 0 && weight <= 128);
      }
      const b = plot.box;
      if (b!==undefined) requireValid(b && [b.x,b.y,b.w,b.h].every(n=>Number.isFinite(n)&&n>=0&&n<=100000) && b.w>=220 && b.h>=150);
      const o = plot.options;
      if (o !== undefined) {
        requireValid(o && flag(o.trajectory) && (o.barExtent===undefined ||
          (Number.isFinite(o.barExtent) && o.barExtent>0)));
        const axes = o.alternateAxes;
        if (axes !== undefined) requireValid(axes && typeof axes.grid==="boolean" &&
          range(axes.xRange) && range(axes.yRange) &&
          (axes.width===undefined || (Number.isFinite(axes.width) && axes.width>=.5 && axes.width<=8)));
      }
      if (o?.curves !== undefined) {
        const curves = o.curves;
        requireValid(Array.isArray(curves) && curves.length <= 5000 &&
          curves.every(c => c && str(c.id) && flag(c.hidden) && color(c.color) && flag(c.dash) &&
            (c.width === undefined || (Number.isFinite(c.width) && c.width >= .5 && c.width <= 8)) &&
            (c.format === undefined || ["bin","hex","dec"].includes(c.format))) &&
          ids(curves.map(c => c.id)));
      }
      if (o!==undefined) requireValid(o && ["Curve","Bar","Table","XY"].includes(o.mode) && str(o.xId) &&
        typeof o.grid==="boolean" && flag(o.dash) && color(o.background) && range(o.xRange) && range(o.yRange) &&
        (o.width===undefined || (Number.isFinite(o.width) && o.width>=0.5 && o.width<=8)));
    }
  }
  requireValid(pending.size===0);
  const active = groups.find(g=>g.name===activeGroup);
  requireValid(active && str(selectedPlot) && (!selectedPlot || names.has(selectedPlot)));
  return {version:1,name:p.name,tree:selectGroup(p.tree, activeGroup),layout:p.layout,linked:p.linked,refreshMs:p.refreshMs,
    trigger:t,variables:p.variables,order:p.order,symbols:p.symbols,elfName:p.elfName ?? "",elfPath:p.elfPath ?? p.elfName ?? "",
    fileKind:p.fileKind === "cfg" ? "cfg" : "json",
    acquisition:{...defaultAcquisition(), ...acquisition}, trace:clampTrace({...defaultTrace(), ...trace, channels: trace.channels})};
}
