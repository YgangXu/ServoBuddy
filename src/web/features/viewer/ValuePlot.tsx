import {XYPlot} from "./XYPlot";
import {formatValue} from "./variableModel";
import type {Project} from "./project";
import type {WaveformSeries} from "@/services/api/samples";
import type {Columns} from "@/features/monitor/useColumns";
import {limits, type Options, numberText} from "./plotData";

export function ValuePlot({options, series, columns, name, formats, catalog}: {
  catalog: ReadonlyMap<string,{address:string}>;
  formats: Project["variables"];
  options: Options; series: WaveformSeries[]; columns: Columns; name: string;
}) {
  const format = (id:string | undefined, n:number) => formatValue(n, formats[id ?? ""] ?? {});
  const styles = new Map(options.curves?.map(style => [style.id,style] as const));
  const xId = options.mode === "XY" ? options.xId || series[0]?.channelId : undefined;
  const rows = series.flatMap(s => {
    const style = xId && s.channelId === xId ? undefined : styles.get(s.channelId ?? "");
    if (style?.hidden) return [];
    const values = columns.data.get(s.channelId || "") || [];
    const address = catalog.get(s.channelId ?? "")?.address;
    return [{...s, address: !address || address === "—" ? "NOT FOUND!" : address,
      color:style?.color ?? s.color, values, value:values[values.length-1],
      bounds:options.mode === "Table" ? limits(values) : []}];
  });
  if (columns.error) return <p role="alert">{columns.error}</p>;
  if (!rows.length) return <p className="mcu-empty">{series.length ? "请在 Plots 中显示序列" : "拖入变量"}</p>;
  if (options.mode === "Table") return <div className="value-scroll"><table aria-label={name}>
    <thead><tr>{["Name", "Address", "Read value", "Write value", "最小值", "最大值"].map(t => <th key={t}>{t}</th>)}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.channelId}><td style={{color:r.color}}>{r.name}</td>
      <td>{r.address}</td><td>{format(r.channelId,r.value)}</td>
      <td title="仿真观察模式不提供硬件写入" aria-disabled="true">—</td><td>{format(r.channelId,r.bounds[0])}</td><td>{format(r.channelId,r.bounds[1])}</td></tr>)}</tbody>
  </table></div>;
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
            <b data-over={over} style={{top:(50-h/2)+"%"}}>{numberText(r.value)}{over && " 超量程"}</b>
          </div>
          <span title={r.name}>{r.name}</span>
        </div>;
      })}
    </div>;
  }
  const x = options.xId ? rows.find(r => r.channelId === options.xId) : rows[0];
  if (!x || rows.length < 2) return <p className="mcu-empty">请添加两个通道并指定 X 轴</p>;
  return <XYPlot key={JSON.stringify([x.channelId,options.xRange,options.yRange])}
    name={name} options={options} x={x} ys={rows.filter(row=>row!==x)}/>;
}
