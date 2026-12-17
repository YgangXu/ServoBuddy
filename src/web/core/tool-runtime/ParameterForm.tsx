import type {ParameterSchema} from "./schema";
import {visibleFields} from "./schema";

interface Props {
  schema: ParameterSchema;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  showAdvanced?: boolean;
}

export function ParameterForm({schema, values, onChange, showAdvanced = false}: Props) {
  const fields = visibleFields(schema, values).filter(field => showAdvanced || !field.advanced);

  return (
    <div className="parameter-form">
      {fields.map(field => {
        const value = values[field.key];
        const setValue = (next: unknown) => onChange({...values, [field.key]: next});
        return (
          <label className="field" key={field.key}>
            <span>{field.label}{field.unit ? ` (${field.unit})` : ""}</span>
            {field.type === "enum" ? (
              <select
                value={String(value ?? "")}
                onChange={event => setValue(event.target.value)}
              >
                {(field.options || []).map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            ) : field.type === "boolean" ? (
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={event => setValue(event.target.checked)}
              />
            ) : field.type === "json" || field.type === "bands" ? (
              <textarea
                rows={field.type === "json" ? 6 : 2}
                value={String(value ?? "")}
                onChange={event => setValue(event.target.value)}
              />
            ) : (
              <input
                type={field.type === "number" ? "number" : "text"}
                value={value === undefined || value === null ? "" : String(value)}
                min={field.min}
                max={field.max}
                step={field.step}
                onChange={event => setValue(
                  field.type === "number" ? event.target.valueAsNumber : event.target.value,
                )}
              />
            )}
            {field.description ? <small className="muted">{field.description}</small> : null}
          </label>
        );
      })}
    </div>
  );
}
