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
  if (text.length > 8000000) throw new Error("Project file is too large");
  const ini = parseIni(text);
  if (!ini.has("settings") && !ini.has("var0") && !ini.has("plot0")) throw new Error("Not an MCUViewer project");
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
    if (byName.has(name) || symbols.some(item => symbolId(item) === id)) throw new Error("MCUViewer variable name or address is duplicated");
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
      const seriesFormat = format === "hex" || format === "bin" || format === "dec" ? format : "dec";
      if (!variables[id]?.format) variables[id] = {...variables[id], format: seriesFormat};
      curves.push({id, hidden: !visible, color: variables[id]?.color ?? "#1d4f91", format: seriesFormat});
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
    elfPath: field(ini, "elf", "file_path").slice(0, 512),
    fileKind: "cfg",
    symbols, variables, order, acquisition, trace,
    tree: {groups, activeGroup: active.name, selectedPlot: selected},
  }));
}

export function readProjectFile(name: string, text: string): Project {
  return looksLikeMcuConfig(name, text) ? readMcuConfig(text, name) : readProject(text);
}

const TYPE_INDEX = new Map(TYPES.map((name, index) => [name, index]));
const HIGH_INDEX = new Map(HIGH.map((name, index) => [name, index]));
const TRACE_INDEX = new Map(TRACE_TYPES.map((name, index) => [name, index]));

function decimal(value: string | undefined, fallback = 0) {
  if (!value) return fallback;
  const parsed = value.startsWith("0x") || value.startsWith("0X") ? Number.parseInt(value, 16) : Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

function packedColor(value: string | undefined) {
  const hex = (value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#1d4f91").slice(1);
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return ((0xff << 24) | (blue << 16) | (green << 8) | red) >>> 0;
}

function variableName(project: Project, id: string) {
  const config = project.variables[id];
  if (config?.removed) return "";
  if (config?.alias) return config.alias;
  const symbol = project.symbols.find(item => symbolId(item) === id);
  return config?.trackedName || symbol?.name || "";
}

function savedIds(project: Project) {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id) || !variableName(project, id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const id of project.order) add(id);
  for (const symbol of project.symbols) add(symbolId(symbol));
  for (const id of Object.keys(project.variables)) if (id.startsWith("watch:")) add(id);
  return ids;
}

function section(name: string, rows: Array<[string, string | number | boolean]>) {
  return "[" + name + "]\n" + rows.map(([key, value]) => key + " = " + String(value)).join("\n") + "\n";
}

/** Write the current project as an MCUViewer 1.1.0 .cfg. */
export function writeMcuConfig(project: Project): string {
  const ids = savedIds(project);
  const names = new Map(ids.map(id => [id, variableName(project, id)]));
  const blocks = [
    section("elf", [["file_path", project.elfPath || project.elfName || ""]]),
    section("settings", [
      ["version", 0],
      ["sample_frequency_hz", project.acquisition.sampleHz],
      ["max_points", project.acquisition.maxPoints],
      ["max_viewport_points", project.acquisition.maxViewPoints],
      ["refresh_on_elf_change", project.acquisition.refreshOnElf],
      ["stop_acq_on_elf_change", project.acquisition.stopOnElf],
      ["probe_type", project.acquisition.probe === "JLINK" ? 1 : 0],
      ["target_name", project.acquisition.targetName],
      ["probe_mode", project.acquisition.probeMode === "HSS" ? 1 : 0],
      ["probe_speed_kHz", project.acquisition.swdKHz],
      ["probe_SN", project.acquisition.probeSerial],
      ["should_log", project.acquisition.logToFile],
      ["log_directory", project.acquisition.logDirectory],
      ["gdb_command", project.acquisition.gdbCommand],
    ]),
    section("trace_settings", [
      ["core_frequency", project.trace.coreKHz],
      ["trace_prescaler", project.trace.prescaler],
      ["max_points", project.trace.maxPoints],
      ["max_viewport_points_percent", project.trace.viewportPercent],
      ["trigger_channel", project.trace.triggerChannel],
      ["trigger_level", project.trace.triggerLevel],
      ["timeout", project.trace.timeout],
      ["probe_type", project.trace.probe === "JLINK" ? 1 : 0],
      ["target_name", project.trace.targetName],
      ["probe_speed_kHz", project.trace.swdKHz],
      ["probe_SN", project.trace.probeSerial],
      ["should_log", project.trace.logToFile],
      ["log_directory", project.trace.logDirectory],
    ]),
  ];
  ids.forEach((id, index) => {
    const config = project.variables[id] ?? {};
    const symbol = project.symbols.find(item => symbolId(item) === id);
    const name = names.get(id) ?? "";
    const tracked = config.trackedName || symbol?.name || name;
    const type = config.baseType === "f32" ? "float" : (config.baseType || symbol?.type || "unknown");
    const high = config.highLevel ?? "-";
    const rows: Array<[string, string | number | boolean]> = [
      ["name", name],
      ["tracked_name", tracked],
      ["address", decimal(config.address || symbol?.address, 0x20000000)],
      ["type", TYPE_INDEX.get(type as typeof TYPES[number]) ?? 0],
      ["color", packedColor(config.color)],
      ["should_update_from_elf", config.updateFromElf !== false],
      ["shift", config.shift ?? 0],
      ["mask", decimal(config.mask, 0xffffffff)],
      ["high_level_type", HIGH_INDEX.get(high) ?? 0],
    ];
    if (high !== "-") {
      rows.push(["frac", config.fractionalBits ?? 15]);
      const baseId = [...names.entries()].find(([, value]) => value === config.base)?.[0];
      if (baseId) rows.push(["base", "1"], ["base_variable", config.base ?? ""]);
      else rows.push(["base", config.base && Number.isFinite(Number(config.base)) ? config.base : "1"], ["base_variable", ""]);
    }
    blocks.push(section("var" + index, rows));
  });
  const plots: Array<{name: string; plot: Project["tree"]["groups"][number]["plots"][number]}> = [];
  const seenPlots = new Set<string>();
  for (const group of project.tree.groups) {
    for (const plot of group.plots) {
      if (seenPlots.has(plot.name)) continue;
      seenPlots.add(plot.name);
      plots.push({name: plot.name, plot});
    }
  }
  plots.forEach((item, index) => {
    const options = item.plot.options ?? defaults;
    const mode = MODES.indexOf(options.mode);
    const rows: Array<[string, string | number | boolean]> = [
      ["name", item.name],
      ["type", mode < 0 ? 0 : mode],
    ];
    if (options.mode === "XY") rows.push(["x_axis_variable", names.get(options.xId) ?? ""]);
    blocks.push(section("plot" + index, rows));
    const styles = new Map((options.curves ?? []).map(curve => [curve.id, curve]));
    (item.plot.seriesIds ?? []).forEach((id, series) => {
      const name = names.get(id);
      if (!name) return;
      const style = styles.get(id);
      const format = style?.format ?? project.variables[id]?.format ?? "dec";
      blocks.push(section(`plot${index}-series${series}`, [
        ["name", name],
        ["visibility", style?.hidden ? false : true],
        ["format", format.toUpperCase()],
      ]));
    });
  });
  project.tree.groups.forEach((group, groupIndex) => {
    blocks.push(section("group" + groupIndex, [["name", group.name]]));
    group.plots.forEach((plot, plotIndex) => {
      blocks.push(section(`group${groupIndex}-plot${plotIndex}`, [
        ["name", plot.name],
        ["visibility", plot.visible],
      ]));
    });
  });
  project.trace.channels.forEach((channel, index) => {
    const rows: Array<[string, string | number | boolean]> = [
      ["name", "CH" + index],
      ["alias", channel.alias],
      ["visibility", channel.visible],
      ["domain", channel.domain === "analog" ? 0 : 1],
    ];
    if (channel.domain === "analog") rows.push(["type", TRACE_INDEX.get(channel.type) ?? 4]);
    blocks.push(section("trace_plot" + index, rows));
  });
  return blocks.join("\n");
}
