/** Versioned parameter schema types and helpers — single source for forms + client validation. */

export type FieldType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "enum"
  | "json"
  | "bands"
  | "channel_ref"
  | "array"
  | "object";

export interface ParameterField {
  key: string;
  label: string;
  type: FieldType;
  default?: unknown;
  options?: Array<{value: string; label: string}>;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  required?: boolean;
  advanced?: boolean;
  /** Show when sibling field matches. */
  when?: {field: string; equals: string | boolean | number};
  description?: string;
  /** Require power-of-two integer (FFT sizes). */
  powerOfTwo?: boolean;
  /** Require odd integer (FIR taps). */
  odd?: boolean;
  /** Decimal places hint for number inputs. */
  precision?: number;
}

export interface ParameterSchema {
  schemaId: string;
  version: string;
  fields: ParameterField[];
  /**
   * Optional cross-field / context checks (Nyquist, Welch pairing, etc.).
   * Runs after per-field validation.
   */
  crossValidate?: (
    values: Record<string, unknown>,
    context?: ValidationContext,
  ) => string[];
}

/** Optional runtime context for Nyquist / resource limits. */
export interface ValidationContext {
  rateHz?: number;
  sampleCount?: number;
  maxNfft?: number;
}

export function defaultValues(schema: ParameterSchema): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of schema.fields) {
    if (field.default !== undefined) values[field.key] = field.default;
  }
  return values;
}

export function visibleFields(
  schema: ParameterSchema,
  values: Record<string, unknown>,
): ParameterField[] {
  return schema.fields.filter(field => {
    if (!field.when) return true;
    return values[field.when.field] === field.when.equals;
  });
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

function asNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim()) {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }
  return undefined;
}

export function validateClient(
  schema: ParameterSchema,
  values: Record<string, unknown>,
  context?: ValidationContext,
): string[] {
  const errors: string[] = [];
  for (const field of visibleFields(schema, values)) {
    const value = values[field.key];
    if (field.required && (value === undefined || value === null || value === "")) {
      errors.push(`${field.label}为必填项`);
      continue;
    }
    if (value === undefined || value === null || value === "") continue;

    if (field.type === "number" || field.type === "integer") {
      const number = asNumber(value);
      if (number === undefined) {
        errors.push(`${field.label}必须是数字`);
        continue;
      }
      if (field.type === "integer" && !Number.isInteger(number)) {
        errors.push(`${field.label}必须是整数`);
      }
      if (field.min !== undefined && number < field.min) {
        errors.push(`${field.label}不能小于 ${field.min}`);
      }
      if (field.max !== undefined && number > field.max) {
        errors.push(`${field.label}不能大于 ${field.max}`);
      }
      if (field.powerOfTwo && !isPowerOfTwo(number)) {
        errors.push(`${field.label}必须是 2 的幂`);
      }
      if (field.odd && (!Number.isInteger(number) || number % 2 === 0)) {
        errors.push(`${field.label}必须是奇数`);
      }
      if (context?.maxNfft !== undefined && field.key === "nfft" && number > context.maxNfft) {
        errors.push(`${field.label}不能大于 ${context.maxNfft}`);
      }
    }

    if (field.type === "enum" && field.options?.length) {
      const allowed = new Set(field.options.map(option => option.value));
      if (!allowed.has(String(value))) {
        errors.push(`${field.label}取值无效`);
      }
    }

    if (field.type === "json" && typeof value === "string" && value.trim()) {
      try {
        JSON.parse(value);
      } catch {
        errors.push(`${field.label}不是合法 JSON`);
      }
    }
    if (field.type === "bands" && typeof value === "string" && value.trim()) {
      for (const part of value.split(",")) {
        const edges = part.trim().split("-").map(Number);
        if (edges.length !== 2 || edges.some(edge => !Number.isFinite(edge))) {
          errors.push(`频带格式错误：${part}`);
        }
      }
    }
  }

  if (schema.crossValidate) {
    errors.push(...schema.crossValidate(values, context));
  }
  return errors;
}

/** FFT / Welch pairing shared by spectrum tools. */
export function fftCrossValidate(
  values: Record<string, unknown>,
  _context?: ValidationContext,
): string[] {
  const errors: string[] = [];
  if (values.method === "welch") {
    const segment = asNumber(values.segment_length);
    const nfft = asNumber(values.nfft);
    const overlap = asNumber(values.overlap);
    if (segment === undefined) errors.push("Welch 段长为必填项");
    if (nfft !== undefined && segment !== undefined && nfft < segment) {
      errors.push("NFFT 不能小于 Welch 段长");
    }
    if (overlap !== undefined && (overlap < 0 || overlap >= 1)) {
      errors.push("重叠必须在 [0, 1) 内");
    }
  }
  return errors;
}

/** Filter family / band-edge / Nyquist checks. */
export function filterCrossValidate(
  values: Record<string, unknown>,
  context?: ValidationContext,
): string[] {
  const errors: string[] = [];
  const family = String(values.family || "iir");
  const kind = String(values.kind || "lowpass");
  const rate = context?.rateHz;
  const nyquist = rate && rate > 0 ? rate / 2 : undefined;

  if (family === "fir") {
    const taps = asNumber(values.taps);
    if (taps === undefined) errors.push("FIR taps 为必填项");
  }
  if (kind === "notch") {
    if (family === "fir") errors.push("陷波仅支持 IIR");
    const q = asNumber(values.q);
    if (q === undefined || q < 0.1 || q > 1000) {
      errors.push("品质因数 Q 必须在 0.1..1000");
    }
  }
  if (family === "iir" && (kind === "lowpass" || kind === "highpass")) {
    const order = asNumber(values.order);
    if (order === undefined) errors.push("IIR 阶数为必填项");
    else if (![2, 4, 6, 8].includes(order)) {
      errors.push("IIR 阶数必须是 2/4/6/8");
    }
  }

  const band = kind === "bandpass" || kind === "bandstop";
  if (band) {
    const low = asNumber(values.cutoff_low_hz);
    const high = asNumber(values.cutoff_high_hz);
    if (low === undefined || high === undefined) {
      errors.push("带通/带阻需要两个截止频率");
    } else if (!(low < high)) {
      errors.push("低截止频率必须小于高截止频率");
    } else if (nyquist !== undefined && !(0 < low && high < nyquist)) {
      errors.push(`截止频率必须满足 0 < f_lo < f_hi < Nyquist (${nyquist} Hz)`);
    }
  } else {
    const cutoff = asNumber(values.cutoff_hz);
    if (cutoff === undefined) {
      errors.push("截止频率为必填项");
    } else if (nyquist !== undefined && !(0 < cutoff && cutoff < nyquist)) {
      errors.push(`截止频率必须满足 0 < f < Nyquist (${nyquist} Hz)`);
    }
  }
  return errors;
}
