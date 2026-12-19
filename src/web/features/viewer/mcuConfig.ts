/** Read an MCUViewer 1.1.0 .cfg project into the ServoBuddy project shape. */

import {defaults, type Mode, type Options} from "./plotData";
import {clampAcquisition, clampTrace, defaultAcquisition, defaultTrace, newProject, readProject, type Project, type TraceChannel, type VariableConfig} from "./project";
import {symbolId} from "./symbolUpdate";

const TYPES = ["unknown", "uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"] as const;
const HIGH = ["-", "signed fixed point", "unsigned fixed point"] as const;
const MODES: Mode[] = ["Curve", "Bar", "Table", "XY"];
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];

type Ini = Map<string, Map<string, string>>;

function parseIni(text: string): Ini {
  const ini: Ini = new Map();
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim().toLowerCase();
      if (!ini.has(section)) ini.set(section, new Map());
      continue;
    }
    const split = line.indexOf("=");
    if (split < 0 || !section) continue;
    ini.get(section)?.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  return ini;
}

function field(ini: Ini, section: string, key: string) {
  return ini.get(section.toLowerCase())?.get(key.toLowerCase()) ?? "";
}

function num(value: string, fallback: number) {
  if (!value.trim()) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function flag(value: string, fallback: boolean) {
  if (!value) return fallback;
  return value.toLowerCase() === "true";
}

function hexAddress(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return "0x0";
  return "0x" + Math.trunc(parsed).toString(16);
}

function colorOf(value: string) {
  const packed = Number(value) >>> 0;
  const hex = (part: number) => part.toString(16).padStart(2, "0");
  return "#" + hex(packed & 0xff) + hex((packed >> 8) & 0xff) + hex((packed >> 16) & 0xff);
}

function maskOf(value: string) {
  const parsed = Number(value);
  const mask = !Number.isFinite(parsed) || parsed === 0 ? 0xffffffff : parsed >>> 0;
  return "0x" + mask.toString(16).padStart(8, "0");
}

function typeSize(type: string) {
  if (type === "uint8_t" || type === "int8_t" || type === "unknown") return 1;
  if (type === "uint16_t" || type === "int16_t") return 2;
  return 4;
}

function baseName(path: string) {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "";
}

export function looksLikeMcuConfig(name: string, text: string) {
  return /\.cfg$/i.test(name) || /^\s*\[/.test(text);
}

export function readMcuConfig(text: string, fileName = "MCUViewer"): Project {
  if (text.length > 8000000) throw new Error("工程文件过大");
  const ini = parseIni(text);
  if (!ini.has("settings") && !ini.has("var0") && !ini.has("plot0")) throw new Error("不是 MCUViewer 工程");
  const project = newProject(fileName.replace(/\.cfg$/i, "") || "MCUViewer");
  const symbols: Project["symbols"] = [];
  const variables: Project["variables"] = {};
  const order: string[] = [];
  const byName = new Map<string, string>();
  const bases: Array<{id: string; base: string}> = [];

  for (let index = 0; index < 2000; index++) {
    const name = field(ini, "var" + index, "name");
    if (!name) break;
    const tracked = field(ini, "var" + index, "tracked_name") || name;
    const type = TYPES[num(field(ini, "var" + index, "type"), 0)] ?? "unknown";
    const address = hexAddress(field(ini, "var" + index, "address"));
    const symbol = {name: tracked, address, size: typeSize(type), type, found: true};
    const id = symbolId(symbol);
    if (byName.has(name) || symbols.some(item => symbolId(item) === id)) throw new Error("MCUViewer 变量名或地址重复");
    symbols.push(symbol);
    byName.set(name, id);
    order.push(id);
    const high = HIGH[num(field(ini, "var" + index, "high_level_type"), 0)] ?? "-";
    const config: VariableConfig = {
      alias: name === tracked ? undefined : name,
      trackedName: name === tracked ? undefined : tracked,
      updateFromElf: flag(field(ini, "var" + index, "should_update_from_elf"), true),
      address,
      baseType: type,
      shift: Math.max(0, Math.trunc(num(field(ini, "var" + index, "shift"), 0))),
      mask: maskOf(field(ini, "var" + index, "mask")),
      color: colorOf(field(ini, "var" + index, "color")),
      highLevel: high,
    };
    if (high !== "-") {
      config.fractionalBits = Math.max(0, Math.trunc(num(field(ini, "var" + index, "frac"), 15)));
      const baseVariable = field(ini, "var" + index, "base_variable");
      if (baseVariable) bases.push({id, base: baseVariable});
      else config.base = field(ini, "var" + index, "base") || "1";
    }
    variables[id] = config;
  }
  for (const item of bases) {
    const baseId = byName.get(item.base);
    if (baseId) variables[item.id] = {...variables[item.id], base: item.base};
  }

  const plots = new Map<string, {seriesIds: string[]; options: Options}>();
  for (let index = 0; index < 128; index++) {
    const name = field(ini, "plot" + index, "name");
    if (!name) break;
    const mode = MODES[num(field(ini, "plot" + index, "type"), 0)] ?? "Curve";
    const seriesIds: string[] = [];
    const curves: NonNullable<Options["curves"]> = [];
    for (let series = 0; series < 5000; series++) {
      const seriesName = field(ini, `plot${index}-series${series}`, "name");
      if (!seriesName) break;
      const id = byName.get(seriesName);
      if (!id || seriesIds.includes(id)) continue;
      seriesIds.push(id);
      const visible = flag(field(ini, `plot${index}-series${series}`, "visibility"), true);
      const format = field(ini, `plot${index}-series${series}`, "format").toLowerCase();
      if (format === "hex" || format === "bin" || format === "dec") {
        variables[id] = {...variables[id], format};
      }
      curves.push({id, hidden: !visible, color: variables[id]?.color ?? "#1d4f91"});
    }
    const xName = field(ini, "plot" + index, "x_axis_variable");
    const xId = mode === "XY" ? (byName.get(xName) ?? "") : "";
    if (xId && !seriesIds.includes(xId)) seriesIds.push(xId);
    plots.set(name, {seriesIds, options: {...defaults, mode, xId, curves}});
  }

  const groups: Project["tree"]["groups"] = [];
  for (let index = 0; index < 100; index++) {
    const name = field(ini, "group" + index, "name");
    if (!name) break;
    const members: Project["tree"]["groups"][number]["plots"] = [];
    for (let plot = 0; plot < 128; plot++) {
      const plotName = field(ini, `group${index}-plot${plot}`, "name");
      if (!plotName) break;
      const definition = plots.get(plotName);
      if (!definition || members.some(item => item.name === plotName)) continue;
      const visibility = field(ini, `group${index}-plot${plot}`, "visibility");
      members.push({
        name: plotName,
        visible: visibility === "" ? true : flag(visibility, true),
        seriesIds: definition.seriesIds,
        options: definition.options,
      });
    }
    groups.push({name, plots: members});
  }
  if (!groups.length) {
    groups.push({
      name: "default group",
      plots: [...plots.entries()].map(([name, definition]) => ({
        name, visible: true, seriesIds: definition.seriesIds, options: definition.options,
      })),
    });
  }
  const counts = new Map<string, number>();
  for (const group of groups) for (const plot of group.plots) counts.set(plot.name, (counts.get(plot.name) ?? 0) + 1);
  for (const group of groups) {
    group.plots = group.plots.map(plot => counts.get(plot.name)! > 1 ? {...plot, shared: true as const} : plot);
  }
  const active = groups[0];
  const selected = active.plots[0]?.name ?? "";

  const channels: TraceChannel[] = defaultTrace().channels.map((fallback, index) => {
    const section = "trace_plot" + index;
    if (!field(ini, section, "name") && !ini.has(section)) return fallback;
    const domain = num(field(ini, section, "domain"), 1) === 0 ? "analog" : "digital";
    const type = TRACE_TYPES[num(field(ini, section, "type"), 4)] ?? "uint32_t";
    return {
      alias: field(ini, section, "alias") || fallback.alias,
      domain,
      type,
      visible: flag(field(ini, section, "visibility"), false),
    };
  });

  const acquisition = clampAcquisition({
    ...defaultAcquisition(),
    sampleHz: Math.trunc(num(field(ini, "settings", "sample_frequency_hz"), defaultAcquisition().sampleHz)),
    maxPoints: Math.trunc(num(field(ini, "settings", "max_points"), defaultAcquisition().maxPoints)),
    maxViewPoints: Math.trunc(num(field(ini, "settings", "max_viewport_points"), defaultAcquisition().maxViewPoints)),
    refreshOnElf: flag(field(ini, "settings", "refresh_on_elf_change"), false),
    stopOnElf: flag(field(ini, "settings", "stop_acq_on_elf_change"), false),
    probe: num(field(ini, "settings", "probe_type"), 0) === 1 ? "JLINK" : "STLINK",
    probeSerial: field(ini, "settings", "probe_sn"),
    swdKHz: Math.trunc(num(field(ini, "settings", "probe_speed_khz"), defaultAcquisition().swdKHz)),
    targetName: field(ini, "settings", "target_name"),
    probeMode: num(field(ini, "settings", "probe_mode"), 0) === 1 ? "HSS" : "NORMAL",
    logToFile: flag(field(ini, "settings", "should_log"), false),
    logDirectory: field(ini, "settings", "log_directory"),
    gdbCommand: field(ini, "settings", "gdb_command") || "gdb",
  });

  const trace = clampTrace({
    ...defaultTrace(),
    coreKHz: Math.trunc(num(field(ini, "trace_settings", "core_frequency"), defaultTrace().coreKHz)),
    prescaler: Math.trunc(num(field(ini, "trace_settings", "trace_prescaler"), defaultTrace().prescaler)),
    maxPoints: Math.trunc(num(field(ini, "trace_settings", "max_points"), defaultTrace().maxPoints)),
    viewportPercent: Math.trunc(num(field(ini, "trace_settings", "max_viewport_points_percent"), defaultTrace().viewportPercent)),
    triggerChannel: Math.trunc(num(field(ini, "trace_settings", "trigger_channel"), -1)),
    triggerLevel: num(field(ini, "trace_settings", "trigger_level"), defaultTrace().triggerLevel),
    timeout: Math.trunc(num(field(ini, "trace_settings", "timeout"), defaultTrace().timeout)) || defaultTrace().timeout,
    probe: num(field(ini, "trace_settings", "probe_type"), 0) === 1 ? "JLINK" : "STLINK",
    probeSerial: field(ini, "trace_settings", "probe_sn"),
    swdKHz: Math.trunc(num(field(ini, "trace_settings", "probe_speed_khz"), defaultTrace().swdKHz)),
    targetName: field(ini, "trace_settings", "target_name"),
    logToFile: flag(field(ini, "trace_settings", "should_log"), false),
    logDirectory: field(ini, "trace_settings", "log_directory") || "logs",
    channels,
  });

  return readProject(JSON.stringify({
    ...project,
    elfName: baseName(field(ini, "elf", "file_path")).slice(0, 512),
    symbols, variables, order, acquisition, trace,
    tree: {groups, activeGroup: active.name, selectedPlot: selected},
  }));
}

export function readProjectFile(name: string, text: string): Project {
  return looksLikeMcuConfig(name, text) ? readMcuConfig(text, name) : readProject(text);
}
