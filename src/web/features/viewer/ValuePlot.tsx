import {useState} from "react";
import {apiRequest} from "@/services/api/client";
import {XYPlot} from "./XYPlot";
import {formatValue} from "./formatValue";
import type {Project, VariableConfig} from "./project";
import type {WaveformSeries} from "@/services/api/samples";
import type {Columns} from "@/features/monitor/useColumns";
import {limits, type Options, numberText} from "./plotData";

function writeBase(config: VariableConfig | undefined, catalog: ReadonlyMap<string, {name?: string}>, columns: Columns): number {
  const text = config?.base ?? "1";
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric !== 0) return numeric;
  for (const [id, row] of catalog) {
    if (id !== text && row.name !== text) continue;
    const values = columns.data.get(id);
    const last = values?.[values.length - 1];
    if (last != null && Number.isFinite(last) && last !== 0) return last;
  }
  return 1;
}

export function ValuePlot({options, series, columns, name, formats, catalog, setFormat, running, sampledIds}: {
  catalog: ReadonlyMap<string,{address:string; type?:string; name?: string; config?: Project["variables"][string]}>;
  formats: Project["variables"];
  options: Options; series: WaveformSeries[]; columns: Columns; name: string;
  setFormat?: (id: string, format: "dec" | "hex" | "bin") => void;
  running?: boolean;
  sampledIds?: readonly string[];
}) {
  const [menu, setMenu] = useState<{id: string; x: number; y: number} | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const sampled = new Set(sampledIds ?? []);
  const format = (id:string | undefined, n:number) => {
    const row = catalog.get(id ?? "");
    const seriesFormat = options.curves?.find(item => item.id === id)?.format;
    return formatValue(n, {...(formats[id ?? ""] ?? {}), format: seriesFormat ?? formats[id ?? ""]?.format, baseType: formats[id ?? ""]?.baseType || row?.type}, row?.type);
  };
  const styles = new Map(options.curves?.map(style => [style.id,style] as const));
  const xId = options.mode === "XY" ? options.xId || series[0]?.channelId : undefined;
  const rows = series.flatMap(s => {
    const style = xId && s.channelId === xId ? undefined : styles.get(s.channelId ?? "");
    if (style?.hidden) return [];
    const values = columns.data.get(s.channelId || "") || [];
    const address = catalog.get(s.channelId ?? "")?.address;
    return [{...s, address: address || "NOT FOUND!",
      color:s.color, values, value:values[values.length-1],
      bounds:options.mode === "Table" ? limits(values) : []}];
  });
  if (columns.error) return <p role="alert">{columns.error}</p>;
  if (!rows.length && options.mode !== "XY") return <p className="mcu-empty">{series.length ? "Show a series in Plots" : "Drop a variable"}</p>;
  if (options.mode === "Table") return <div className="value-scroll"><table aria-label={name}>
    <thead><tr>{["Name", "Address", "Read value", "Write value", "最小值", "最大值"].map(t => <th key={t}>{t}</th>)}</tr></thead>
    <tbody>{rows.map(r => {
      const id = r.channelId ?? "";
      const locked = Boolean(running && sampled.size && !sampled.has(id));
      return <tr key={r.channelId}><td><i className="mcu-swatch" style={{background:r.color}} aria-hidden="true"/>{r.name}</td>
      <td>{r.address}</td><td onContextMenu={event => {
        const row = catalog.get(r.channelId ?? "");
        const kind = formats[r.channelId ?? ""]?.baseType || row?.type;
        const high = formats[r.channelId ?? ""]?.highLevel;
        if (!r.channelId || kind === "float" || kind === "f32" || high === "signed fixed point" || high === "unsigned fixed point") return;
        event.preventDefault();
        setMenu({id: r.channelId, x: event.clientX, y: event.clientY});
      }}>{format(r.channelId,r.value)}</td>
      <td><input aria-label={"Write value " + r.name} inputMode="decimal" disabled={locked}
        value={drafts[id] ?? ""}
        onChange={event => {
          const text = event.target.value;
          if (/[^0-9.+\-]/.test(text)) return;
          setDrafts(current => ({...current, [id]: text}));
        }}
        onKeyDown={event => {
          if (event.key !== "Enter" || !running) return;
          const value = Number(drafts[id] ?? "");
          if (!Number.isFinite(value) || !r.address || r.address === "NOT FOUND!") return;
          const row = catalog.get(id);
          const config = formats[id] ?? row?.config ?? {};
          void apiRequest("/api/v1/probe/write", {method: "POST", body: {
            address: r.address, value, config, base: writeBase(config, catalog, columns),
          }}).then(() => setDrafts(current => ({...current, [id]: ""}))).catch(error => {
            window.alert(error instanceof Error ? error.message : "Error while writing new value!");
          });
        }} /></td><td>{format(r.channelId,r.bounds[0])}</td><td>{format(r.channelId,r.bounds[1])}</td></tr>;
    })}</tbody>
  </table>{menu && setFormat ? <div className="var-context" role="menu" aria-label="format"
      style={{left: menu.x, top: menu.y}} onMouseLeave={() => setMenu(null)}>
      {(["dec","hex","bin"] as const).map(item => <button key={item} type="button" role="menuitemradio"
        aria-checked={(options.curves?.find(item => item.id === menu.id)?.format ?? formats[menu.id]?.format ?? "dec") === item}
        onClick={() => { setFormat(menu.id, item); setMenu(null); }}>{item}</button>)}
    </div> : null}</div>;
  if (options.mode === "Bar") {
    const extent = options.barExtent ?? (Math.max(...rows.map(r => Number.isFinite(r.value) ? Math.abs(r.value) : 0)) || 1);
    return <div className="value-scroll bar-chart" aria-label={name}>
      <div className="bar-scale" aria-label="Value">
        <span>+{numberText(extent)}</span><span>0</span><span>−{numberText(extent)}</span>
      </div>
      {rows.map(r => {
        const valid = Number.isFinite(r.value);
        const over = valid && Math.abs(r.value)>extent;
        const h = valid ? Math.max(-1,Math.min(1,r.value/extent))*50 : 0;
        return <div key={r.channelId} className="value-bar">
          <div className="bar-track">
            <i style={{bottom:(50+Math.min(0,h))+"%",height:Math.abs(h)+"%",background:r.color}}/>
            <b data-over={over} style={{top:(50-h/2)+"%"}}>{Number.isFinite(r.value) ? r.value.toFixed(5) : "—"}</b>
          </div>
          <span title={r.name}>{r.name}</span>
        </div>;
      })}
    </div>;
  }
  const x = options.xId ? rows.find(r => r.channelId === options.xId) : rows[0];
  const axis = x ?? {channelId: "", name: "", color: "#385676", points: [], values: []};
  return <>
    {(!x || rows.length < 2) && <p className="mcu-empty">Add two variables and choose the X-axis variable</p>}
    <XYPlot key={JSON.stringify([axis.channelId,options.xRange,options.yRange])}
      name={name} options={options} x={axis} ys={rows.filter(row=>row!==x)}/>
  </>;
}
