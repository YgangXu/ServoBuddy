import type {EnvelopePoint, WaveformSeries} from "@/services/api/samples";
import type {VariableConfig} from "./project";

export interface SampleView {
  id: string;
  name: string;
  type: string;
  config: VariableConfig;
}

const bits = new DataView(new ArrayBuffer(4));

export function typeSize(type: string): number {
  if (type === "uint8_t" || type === "int8_t" || type === "unknown") return 1;
  if (type === "uint16_t" || type === "int16_t") return 2;
  return 4;
}

/** MCUViewer clamps shift and fractional bits to the variable width minus one. */
export function clampBits(value: number, type: string): number {
  const limit = Math.max(0, typeSize(type) * 8 - 1);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(limit, Math.trunc(value)));
}

export function sizeType(size: number): string {
  if (size === 1) return "uint8_t";
  if (size === 2) return "uint16_t";
  if (size === 4) return "uint32_t";
  return "unknown";
}

function maskOf(config: VariableConfig): number {
  const text = (config.mask ?? "0xFFFFFFFF").replace(/^0x/i, "");
  const value = Number.parseInt(text, 16);
  return Number.isFinite(value) ? value >>> 0 : 0xFFFFFFFF;
}

function sourceType(type: string): string {
  return type === "f32" ? "float" : type;
}

function passthrough(row: SampleView): boolean {
  const type = sourceType(row.config.baseType || row.type);
  return (row.config.shift ?? 0) === 0 && maskOf(row.config) === 0xFFFFFFFF
    && (!row.config.highLevel || row.config.highLevel === "-")
    && (type === "float" || type === sourceType(row.type));
}

function toRaw(value: number, type: string): number {
  const kind = sourceType(type);
  if (kind === "float") {
    bits.setFloat32(0, value, true);
    return bits.getUint32(0, true);
  }
  const width = typeSize(kind);
  const truncated = Math.trunc(value);
  if (width === 1) return truncated & 0xff;
  if (width === 2) return truncated & 0xffff;
  return truncated >>> 0;
}

function fromRaw(raw: number, type: string): number {
  const kind = sourceType(type);
  if (kind === "float") {
    bits.setUint32(0, raw >>> 0, true);
    return bits.getFloat32(0, true);
  }
  if (kind === "int8_t") return (raw << 24) >> 24;
  if (kind === "int16_t") return (raw << 16) >> 16;
  if (kind === "int32_t") return raw | 0;
  const width = typeSize(kind);
  if (width === 1) return raw & 0xff;
  if (width === 2) return raw & 0xffff;
  return raw >>> 0;
}

function signedRaw(raw: number, type: string): number {
  const width = typeSize(sourceType(type));
  if (width === 1) return (raw << 24) >> 24;
  if (width === 2) return (raw << 16) >> 16;
  return raw | 0;
}

function baseNumber(config: VariableConfig, bases: ReadonlyMap<string, number>): number {
  const text = config.base ?? "1";
  if (bases.has(text)) return bases.get(text) ?? 1;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric !== 0 ? numeric : 1;
}

/** MCUViewer 1.1.0: ((raw >> shift) & mask), then base type or fixed-point interpretation. */
export function transformSample(value: number, row: SampleView, bases: ReadonlyMap<string, number> = new Map()): number {
  if (!Number.isFinite(value) || passthrough(row)) return value;
  const type = row.config.baseType || row.type;
  const shift = Math.max(0, Math.trunc(row.config.shift ?? 0));
  const raw = (shift >= 32 ? 0 : toRaw(value, row.type) >>> shift) & maskOf(row.config);
  if (row.config.highLevel === "signed fixed point" || row.config.highLevel === "unsigned fixed point") {
    const width = clampBits(row.config.fractionalBits ?? 15, type);
    const integer = row.config.highLevel === "signed fixed point" ? signedRaw(raw, type) : raw >>> 0;
    return (integer / (1 << width)) * baseNumber(row.config, bases);
  }
  return fromRaw(raw, type);
}

export function lastValues(rows: readonly SampleView[], columns: ReadonlyMap<string, readonly number[]>): Map<string, number> {
  const bases = new Map<string, number>();
  for (const row of rows) {
    const values = columns.get(row.id);
    const last = values?.length ? values[values.length - 1] : undefined;
    if (last != null && Number.isFinite(last)) {
      bases.set(row.name, last);
      bases.set(row.id, last);
    }
  }
  return bases;
}

export function transformColumns(rows: readonly SampleView[], source: ReadonlyMap<string, number[]>): Map<string, number[]> {
  const apply = (bases: ReadonlyMap<string, number>) => {
    const result = new Map<string, number[]>();
    for (const row of rows) {
      const values = source.get(row.id);
      if (!values) continue;
      result.set(row.id, values.map(value => transformSample(value, row, bases)));
    }
    return result;
  };
  return apply(lastValues(rows, apply(new Map())));
}

export function transformSeries(rows: readonly SampleView[], series: readonly WaveformSeries[]): WaveformSeries[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  const apply = (bases: ReadonlyMap<string, number>) => series.map(item => {
    const row = byId.get(item.channelId || "");
    if (!row) return item;
    const point = (value: number | null): number | null =>
      value == null ? null : transformSample(value, row, bases);
    return {...item, points: item.points.map((entry: EnvelopePoint) => ({
      ...entry, min: point(entry.min), max: point(entry.max),
    }))};
  });
  const first = apply(new Map());
  const bases = new Map<string, number>();
  for (const item of first) {
    const row = byId.get(item.channelId || "");
    const point = item.points[item.points.length - 1];
    if (row && point && point.min != null && point.min === point.max) {
      bases.set(row.name, point.min);
      bases.set(row.id, point.min);
    }
  }
  return apply(bases);
}
