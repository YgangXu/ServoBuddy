import type {ParameterSchema} from "./schema";
import {visibleFields} from "./schema";

interface Props {
  schema: ParameterSchema;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  showAdvanced?: boolean;
  errors?: string[];
  choices?: Record<string, Array<{value:string;label:string}>>;
}

function fieldError(errors: string[] | undefined, label: string): string | undefined {
  return errors?.find(error => error.startsWith(label));
}

export function ParameterForm({
  schema,
  values,
  onChange,
  showAdvanced = false,
  errors = [],
  choices = {},
}: Props) {
  const fields = visibleFields(schema, values).filter(field => showAdvanced || !field.advanced);

  return (
    <div className="parameter-form" aria-label="算法参数表单">
      {fields.map(field => {
        const value = values[field.key];
        const setValue = (next: unknown) => onChange({...values,...(field.key==="compare_dataset_id"?{compare_channel_id:"",compare_first:undefined}:{}), [field.key]: next});
        const error = fieldError(errors, field.label);
        const controlId = `param-${schema.schemaId}-${field.key}`;
        const rowKey = field.when
          ? `${field.key}:${String(field.when.equals)}`
          : field.key;
        const numeric = field.type === "number" || field.type === "integer";
        return (
          <label className={`field${error ? " has-error" : ""}`} key={rowKey} htmlFor={controlId}>
            <span>{field.label}{field.unit ? ` (${field.unit})` : ""}</span>
            {field.type === "enum" || choices[field.key] ? (
              <select
                id={controlId}
                aria-label={field.label}
                aria-invalid={error ? true : undefined}
                value={String(value ?? "")}
                onChange={event => setValue(event.target.value)}
              >
                {(choices[field.key] || field.options || []).map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            ) : field.type === "boolean" ? (
              <input
                id={controlId}
                type="checkbox"
                aria-label={field.label}
                aria-invalid={error ? true : undefined}
                checked={Boolean(value)}
                onChange={event => setValue(event.target.checked)}
              />
            ) : field.type === "json" || field.type === "bands" ? (
              <textarea
                id={controlId}
                rows={field.type === "json" ? 6 : 2}
                aria-label={field.label}
                aria-invalid={error ? true : undefined}
                value={String(value ?? "")}
                onChange={event => setValue(event.target.value)}
              />
            ) : (
              <input
                id={controlId}
                type={numeric ? "number" : "text"}
                aria-label={field.label}
                aria-invalid={error ? true : undefined}
                value={value === undefined || value === null ? "" : String(value)}
                min={field.min}
                max={field.max}
                step={field.step ?? (field.type === "integer" ? 1 : undefined)}
                onChange={event => setValue(
                  numeric
                    ? (event.target.value === "" ? undefined : event.target.valueAsNumber)
                    : event.target.value,
                )}
              />
            )}
            {field.description ? (
              <small className="muted hint-tooltip" title={field.description}>说明</small>
            ) : null}
            {error ? <small className="field-error" role="alert">{error}</small> : null}
          </label>
        );
      })}
    </div>
  );
}

export function schemaHasAdvanced(schema: ParameterSchema): boolean {
  return schema.fields.some(field => field.advanced);
}
