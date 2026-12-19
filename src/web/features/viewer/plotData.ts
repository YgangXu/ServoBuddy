export type Mode = "Curve" | "Bar" | "Table" | "XY";
export interface CurveStyle {id: string; hidden?: boolean; color?: string; width?: number; dash?: boolean; format?: "dec" | "hex" | "bin"}
interface Axes {
  grid: boolean;
  width?: number;
  xRange?: [number,number];
  yRange?: [number,number];
}
export interface Options extends Axes {
  mode: Mode;
  curves?: CurveStyle[];
  xId: string;
  background?: string;
  dash?: boolean;
  barExtent?: number;
  trajectory?: boolean;
  alternateAxes?: Axes;
}

// Keep v1 active-axis fields readable by older project readers.
export function switchMode(options: Options, mode: Mode): Options {
  if ((mode === "XY") === (options.mode === "XY")) return {...options, mode};
  const {grid, width, xRange, yRange, alternateAxes, ...rest} = options;
  return {...rest, mode, grid:alternateAxes?.grid ?? true, width:alternateAxes?.width,
    xRange:alternateAxes?.xRange, yRange:alternateAxes?.yRange,
    alternateAxes:{grid,width,xRange,yRange}};
}

export function xyPath(x:number[], y:number[], px:(v:number)=>number, py:(v:number)=>number, line:boolean) {
  let path = "", connected = false;
  for (let i=0; i<Math.min(x.length,y.length); i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) { connected=false; continue; }
    const a=px(x[i]), b=py(y[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) { connected=false; continue; }
    path += (connected && line ? "L" : "M") + a + " " + b + (connected && line ? "" : "h0.01");
    connected=true;
  }
  return path;
}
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

export function changeCurve(options: Options, id: string, patch?: Partial<Omit<CurveStyle,"id">>): Options {
  const styles = new Map<string,CurveStyle>(options.curves?.map(item => [item.id,item] as const));
  if (patch) styles.set(id,{...styles.get(id),id,...patch});
  else styles.delete(id);
  return {...options,curves:Array.from(styles.values())};
}
