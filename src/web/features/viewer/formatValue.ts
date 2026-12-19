import type {VariableConfig} from "./project";

export function formatValue(value:number, config:VariableConfig, type = "") {
  if(!Number.isFinite(value)) return "—";
  const kind = config.baseType || type;
  if (kind === "float" || kind === "f32" || config.highLevel === "signed fixed point" || config.highLevel === "unsigned fixed point")
    return value.toFixed(6);
  const integer = BigInt(Math.trunc(value));
  if (config.format === "hex") return "0x" + (integer < 0n ? BigInt.asUintN(64, integer) : integer).toString(16);
  if (config.format === "bin") {
    const width = kind === "uint8_t" || kind === "int8_t" ? 8 : kind === "uint16_t" || kind === "int16_t" ? 16 : 32;
    return "0b" + BigInt.asUintN(width, integer).toString(2).padStart(width, "0");
  }
  return integer.toString();
}
