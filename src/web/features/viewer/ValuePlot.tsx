import {XYPlot} from "./XYPlot";
import {formatValue} from "./variableModel";
import type {Project} from "./project";
import type {WaveformSeries} from "@/services/api/samples";
import type {Columns} from "@/features/monitor/useColumns";
import {limits, type Options, numberText} from "./plotData";

export function ValuePlot({options, series, columns, name, formats}: {
  formats: Project["variables"];
  options: Options; series: WaveformSeries[]; columns: Columns; name: string;
}) {
  const format = (id:string | undefined, n:number) => formatValue(n, formats[id ?? ""] ?? {});
  const rows = series.map(s => {
    const values = columns.data.get(s.channelId || "") || [];
    return {...s, values, value: values[values.length - 1], bounds: limits(values)};
  });
  if (columns.error) return <p role="alert">{columns.error}</p>;
  if (!rows.length) return <p className="mcu-empty">拖入变量</p>;
  if (options.mode === "Table") return <div className="value-scroll"><table aria-label={name}>
    <thead><tr>{["通道", "最新值", "最小值", "最大值"].map(t => <th key={t}>{t}</th>)}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.channelId}><td style={{color:r.color}}>{r.name}</td>
      <td>{format(r.channelId,r.value)}</td><td>{format(r.channelId,r.bounds[0])}</td><td>{format(r.channelId,r.bounds[1])}</td></tr>)}</tbody>
  </table></div>;
  if (options.mode === "Bar") {
    const extent = options.barExtent ?? (Math.max(...rows.map(r => Number.isFinite(r.value) ? Math.abs(r.value) : 0)) || 1);
    return <div className="value-scroll" aria-label={name}>
      <div className="bar-scale"><span>−{numberText(extent)}</span><span>0</span><span>+{numberText(extent)}</span></div>
      {rows.map(r => {
      const w = Number.isFinite(r.value) ? Math.max(-1,Math.min(1,r.value / extent)) * 50 : 0;
      return <div key={r.channelId} className="value-bar"><span>{r.name}</span>
        <div><i style={{left: (50 + Math.min(w, 0)) + "%", width: Math.abs(w) + "%", background:r.color}} /></div>
        <b data-over={Number.isFinite(r.value) && Math.abs(r.value)>extent}>
          {numberText(r.value)}{Math.abs(r.value)>extent && " 超量程"}</b></div>;
    })}</div>;
  }
  const x = options.xId ? rows.find(r => r.channelId === options.xId) : rows[0];
  if (!x || rows.length < 2) return <p className="mcu-empty">请添加两个通道并指定 X 轴</p>;
  return <XYPlot key={JSON.stringify([x.channelId,options.xRange,options.yRange])}
    name={name} options={options} x={x} ys={rows.filter(row=>row!==x)}/>;
}
