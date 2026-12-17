/** Versioned parameter schema types and helpers. */

export type FieldType =
  | "string"
  | "number"
  | "boolean"
  | "enum"
  | "json"
  | "bands"
  | "channel_ref";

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
}

export interface ParameterSchema {
  schemaId: string;
  version: string;
  fields: ParameterField[];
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

export function validateClient(
  schema: ParameterSchema,
  values: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  for (const field of visibleFields(schema, values)) {
    const value = values[field.key];
    if (field.required && (value === undefined || value === null || value === "")) {
      errors.push(`${field.label}为必填项`);
      continue;
    }
    if (field.type === "number" && value !== undefined && value !== null && value !== "") {
      const number = Number(value);
      if (!Number.isFinite(number)) errors.push(`${field.label}必须是数字`);
      if (field.min !== undefined && number < field.min) {
        errors.push(`${field.label}不能小于 ${field.min}`);
      }
      if (field.max !== undefined && number > field.max) {
        errors.push(`${field.label}不能大于 ${field.max}`);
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
  return errors;
}
