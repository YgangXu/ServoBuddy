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

export interface FieldCondition {
  field: string;
  equals?: string | boolean | number;
  oneOf?: Array<string | boolean | number>;
  /** Match when the sibling is unset or blank. */
  empty?: boolean;
  also?: FieldCondition;
}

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
  /** Show when sibling fields match. `oneOf` matches any listed value; `also` adds another condition. */
  when?: FieldCondition;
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

function conditionMatches(condition: FieldCondition, values: Record<string, unknown>): boolean {
  const current = values[condition.field];
  const matched = condition.empty
    ? current === undefined || current === null || current === ""
    : condition.oneOf
      ? condition.oneOf.includes(current as string | boolean | number)
      : current === condition.equals;
  if (!matched) return false;
  return condition.also ? conditionMatches(condition.also, values) : true;
}

export function visibleFields(
  schema: ParameterSchema,
  values: Record<string, unknown>,
): ParameterField[] {
  return schema.fields.filter(field => !field.when || conditionMatches(field.when, values));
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
      if (context?.rateHz && context.rateHz > 0 && /cutoff|centerFrequency|frequencyMax|lowCut|highCut|fundamentalHz/.test(field.key)) {
        if (number <= 0 || number >= context.rateHz / 2) {
          errors.push(`${field.label}必须大于 0 且小于奈奎斯特频率 ${context.rateHz / 2} Hz`);
        }
      }
      if (context?.sampleCount && /^(windowLength|windowLengthSamples|segmentLength)$/.test(field.key) && number > context.sampleCount) {
        errors.push(`${field.label}不能大于当前分析样本数 ${context.sampleCount}`);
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
