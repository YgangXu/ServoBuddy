import {useState} from "react";
import type {WaveformSeries} from "@/services/api/samples";
import type {Columns} from "@/features/monitor/useColumns";
import {limits, pairs, type Options, numberText} from "./plotData";

export function ValuePlot({options, series, columns, name}: {
  options: Options; series: WaveformSeries[]; columns: Columns; name: string;
}) {
  const [zoom, setZoom] = useState(1);
  const rows = series.map(s => {
    const values = columns.data.get(s.channelId || "") || [];
    return {...s, values, value: values[values.length - 1], bounds: limits(values)};
  });
  if (columns.error) return <p role="alert">{columns.error}</p>;
  if (!rows.length) return <p className="mcu-empty">拖入变量</p>;
  if (options.mode === "Table") return <div className="value-scroll"><table aria-label={name}>
    <thead><tr>{["通道", "最新值", "最小值", "最大值"].map(t => <th key={t}>{t}</th>)}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.channelId}><td style={{color:r.color}}>{r.name}</td>
      <td>{numberText(r.value)}</td><td>{numberText(r.bounds[0])}</td><td>{numberText(r.bounds[1])}</td></tr>)}</tbody>
  </table></div>;
  if (options.mode === "Bar") {
    const extent = Math.max(...rows.map(r => Number.isFinite(r.value) ? Math.abs(r.value) : 0)) || 1;
    return <div className="value-scroll" aria-label={name}>{rows.map(r => {
      const w = Number.isFinite(r.value) ? r.value / extent * 50 : 0;
      return <div key={r.channelId} className="value-bar"><span>{r.name}</span>
        <div><i style={{left: (50 + Math.min(w, 0)) + "%", width: Math.abs(w) + "%", background:r.color}} /></div>
        <b>{numberText(r.value)}</b></div>;
    })}</div>;
  }
  const x = options.xId ? rows.find(r => r.channelId === options.xId) : rows[0];
  if (!x || rows.length < 2) return <p className="mcu-empty">请添加两个通道并指定 X 轴</p>;
  const tracks = rows.filter(r => r !== x).map(r => ({...r, points:pairs(x.values, r.values)}));
  const [xmin, xmax] = options.xRange ?? limits(tracks.flatMap(r => r.points.map(p => p[0])));
  const [ymin, ymax] = options.yRange ?? limits(tracks.flatMap(r => r.points.map(p => p[1])));
  if (xmin == null) return <p className="mcu-empty">暂无同步有效样本</p>;
  const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
  const dx = (xmax - xmin || 1) * (options.xRange?0.5:0.54) / zoom, dy = (ymax - ymin || 1) * (options.yRange?0.5:0.54) / zoom;
  return <div className="value-xy" onDoubleClick={() => setZoom(1)}
    onWheel={e => setZoom(z => Math.min(64, Math.max(1, z * (e.deltaY < 0 ? 1.25 : 0.8))))}>
    <div>X · {x.name}　{tracks.map(t => <span key={t.channelId} style={{color:t.color}}> Y · {t.name} </span>)}
      <button onClick={() => setZoom(1)}>复位 ×{numberText(zoom)}</button></div>
    <svg role="img" aria-label={name} viewBox="0 0 600 240" preserveAspectRatio="none">
      <svg x="72" y="10" width="510" height="202" overflow="hidden">
        {options.grid && [0,1,2,3,4].map(i => <path key={i} stroke="#dae5f1" d={`M${i*127.5} 0v202 M0 ${i*50.5}h510`} />)}
        {tracks.map(t => <path key={t.channelId} data-pairs={t.points.length} stroke={t.color} strokeLinecap="round" strokeWidth={options.width??2.6}
          d={t.points.map(([a,b]) => `M${255+(a-cx)*255/dx} ${101-(b-cy)*101/dy}h0.01`).join("")} />)}
      </svg>
      {[0,1,2,3,4].map(i => <g key={i} fontSize="11" fill="#49617c">
        <text x="67" y={14+i*50.5} textAnchor="end">{numberText(cy+dy*(1-i/2))}</text>
        <text x={72+i*127.5} y="230" textAnchor={i===4?"end":"middle"}>{numberText(cx+dx*(i/2-1))}</text>
      </g>)}
    </svg>
  </div>;
}
