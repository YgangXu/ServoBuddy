export type Mode = "Curve" | "Bar" | "Table" | "XY";
export interface CurveStyle {id: string; hidden?: boolean; color?: string; width?: number; dash?: boolean}
export interface Options {curves?: CurveStyle[]; mode: Mode; xId: string; grid: boolean; background?: string; width?: number; dash?: boolean; xRange?: [number,number]; yRange?: [number,number]}
export const defaults: Options = {mode: "Curve", xId: "", grid: true};

export function pairs(x: number[], y: number[]) {
  const points: [number, number][] = [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i])) points.push([x[i], y[i]]);
  }
  return points;
}

export {limits} from "../analysis/limits";

export const numberText = (n?: number) => n != null && Number.isFinite(n) ? String(+n.toPrecision(6)) : "—";
