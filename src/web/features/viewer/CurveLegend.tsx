import {ChannelHighlight} from "./ChannelHighlight";
import {useContext, useState, type ReactNode} from "react";
import type {WaveformSeries} from "@/services/api/samples";
import {changeCurve, type CurveStyle, type Options} from "./plotData";

interface Props {
  series: WaveformSeries[];
  options: Options;
  change: (options: Options) => void;
  markerValue?: (id: string) => number | undefined;
  recolor?: (id: string, color: string) => void;
  children: (visible: WaveformSeries[]) => ReactNode;
}

/** Plot-local presentation only. Keep point buffers and channel assignments intact. */
export function CurveLegend({series, options, change, markerValue, recolor, children}: Props) {
  const {id:focus, show:setFocus} = useContext(ChannelHighlight);
  const [editing, setEditing] = useState<string>();
  const styles = new Map<string, CurveStyle>(options.curves?.map(item => [item.id, item] as const));
  const active = series.find(item => item.channelId === editing);
  const current = editing ? styles.get(editing) : undefined;
  function update(id: string, patch?: Partial<Omit<CurveStyle, "id">>) {
    change(changeCurve(options,id,patch));
  }
  const visible = series.flatMap(item => {
    const style = styles.get(item.channelId ?? "");
    if (style?.hidden) return [];
    const emphasized = !!focus && focus === item.channelId;
    return [{...item, color: item.color,
      strokeWidth: (style?.width ?? options.width ?? 1.2) + (emphasized ? 1.5 : 0),
      dashed: style?.dash ?? options.dash ?? false}];
  });
  return <>
    {series.length > 0 && <div className="curve-legend" role="group" aria-label="曲线图例">
      {series.map(item => {
        const id = item.channelId;
        if (!id) return null;
        const style = styles.get(id);
        const marked = markerValue?.(id);
        const name = (item.name || id) + (marked != null && Number.isFinite(marked) ? " = " + marked : "");
        return <span key={id} data-highlight={focus===id} onMouseEnter={() => setFocus(id)} onMouseLeave={() => setFocus(undefined)}>
          <button type="button" aria-label={"显示曲线 " + name} aria-pressed={!style?.hidden}
            onFocus={() => setFocus(id)} onBlur={() => setFocus(undefined)}
            title="单击切换显示，右键编辑样式"
            onContextMenu={e => {e.preventDefault(); e.stopPropagation(); setEditing(id);}}
            onClick={() => update(id, {hidden: !style?.hidden})}>
            <i style={{borderColor: item.color,
              borderTopStyle: (style?.dash ?? options.dash) ? "dashed" : "solid",
              borderTopWidth: style?.width ?? options.width ?? 1.2}}/>{name}
          </button>
          <button type="button" aria-label={"曲线样式 " + name} aria-expanded={editing === id}
            onClick={() => setEditing(editing === id ? undefined : id)}>⋯</button>
        </span>;
      })}
    </div>}
    {editing && active && <div className="curve-style" role="group" aria-label="曲线样式设置"
      onKeyDown={e => {if (e.key === "Escape") setEditing(undefined);}}>
      <strong>{active.name || editing}</strong>
      <input type="color" aria-label="曲线颜色" value={active.color}
        onChange={e => recolor ? recolor(editing, e.target.value) : update(editing, {color:e.target.value})}/>
      <label>线宽 <input type="range" min=".5" max="8" step=".1" value={current?.width ?? options.width ?? 1.2}
        onChange={e => update(editing, {width:e.target.valueAsNumber})}/></label>
      <select aria-label="曲线线型" value={(current?.dash ?? options.dash) ? "dash" : "solid"}
        onChange={e => update(editing, {dash:e.target.value === "dash"})}>
        <option value="solid">实线</option><option value="dash">虚线</option>
      </select>
      <button onClick={() => update(editing, current?.hidden ? {color:undefined,width:undefined,dash:undefined} : undefined)}>恢复默认</button>
      <button onClick={() => setEditing(undefined)}>完成</button>
    </div>}
    {children(visible)}
  </>;
}
