import {useEffect, useRef, useState} from "react";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import {getAuthToken} from "@/services/api/client";
import {decodeColumns, limits, pairs, type Options} from "./plotData";

// All value plots share one interleaved window. Keep one request in flight
// and skip superseded live frames instead of queuing work on the sampler.
export function useColumns(frame: DisplayFrame | null, ids: string[], live: boolean) {
  const key = JSON.stringify(ids);
  const latest = useRef(frame);
  latest.current = frame;
  const stoppedFrame = live ? null : frame;
  const [data, setData] = useState(new Map<string, number[]>());
  const [error, setError] = useState("");
  useEffect(() => {
    const channels: string[] = JSON.parse(key);
    setData(new Map());
    setError("");
    if (!channels.length) return;
    const controller = new AbortController();
    let timer = 0;
    let previous: DisplayFrame | null = null;
    async function read() {
      const current = latest.current;
      try {
        if (!current || previous === current) return;
        const first = current.first_sample_index;
        const count = current.last_sample_index - first + 1;
        if (count < 1 || count > 2048) throw new Error("超出监视窗口");
        const query = new URLSearchParams({from_sample_index: String(first), sample_count: String(count), channel_ids: channels.join(",")});
        const token = getAuthToken();
        const response = await fetch("/api/v1/monitor/samples?" + query, {
          signal: controller.signal, headers: token ? {Authorization: "Bearer " + token} : {},
        });
        if (!response.ok) throw new Error("无法读取当前窗口 (" + response.status + ")");
        const columns = decodeColumns(await response.arrayBuffer(), channels, count);
        if (!controller.signal.aborted) {
          previous = current;
          setData(columns);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(String(e));
      } finally {
        if (live && !controller.signal.aborted) timer = window.setTimeout(read, 125);
      }
    }
    void read();
    return () => {controller.abort(); window.clearTimeout(timer);};
  }, [key, live, stoppedFrame]);
  return {data, error};
}

export const numberText = (n?: number) => n != null && Number.isFinite(n) ? String(+n.toPrecision(6)) : "—";

export function ValuePlot({options, series, columns, name}: {
  options: Options; series: WaveformSeries[]; columns: ReturnType<typeof useColumns>; name: string;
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
  const [xmin, xmax] = limits(tracks.flatMap(r => r.points.map(p => p[0])));
  const [ymin, ymax] = limits(tracks.flatMap(r => r.points.map(p => p[1])));
  if (xmin == null) return <p className="mcu-empty">暂无同步有效样本</p>;
  const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
  const dx = (xmax - xmin || 1) * 0.54 / zoom, dy = (ymax - ymin || 1) * 0.54 / zoom;
  return <div className="value-xy" onDoubleClick={() => setZoom(1)}
    onWheel={e => setZoom(z => Math.min(64, Math.max(1, z * (e.deltaY < 0 ? 1.25 : 0.8))))}>
    <div>X · {x.name}　{tracks.map(t => <span key={t.channelId} style={{color:t.color}}> Y · {t.name} </span>)}
      <button onClick={() => setZoom(1)}>复位 ×{numberText(zoom)}</button></div>
    <svg role="img" aria-label={name} viewBox="0 0 600 240" preserveAspectRatio="none">
      <svg x="72" y="10" width="510" height="202" overflow="hidden">
        {options.grid && [0,1,2,3,4].map(i => <path key={i} stroke="#dae5f1" d={`M${i*127.5} 0v202 M0 ${i*50.5}h510`} />)}
        {tracks.map(t => <path key={t.channelId} data-pairs={t.points.length} stroke={t.color} strokeLinecap="round" strokeWidth="2.6"
          d={t.points.map(([a,b]) => `M${255+(a-cx)*255/dx} ${101-(b-cy)*101/dy}h0.01`).join("")} />)}
      </svg>
      {[0,1,2,3,4].map(i => <g key={i} fontSize="11" fill="#49617c">
        <text x="67" y={14+i*50.5} textAnchor="end">{numberText(cy+dy*(1-i/2))}</text>
        <text x={72+i*127.5} y="230" textAnchor={i===4?"end":"middle"}>{numberText(cx+dx*(i/2-1))}</text>
      </g>)}
    </svg>
  </div>;
}
