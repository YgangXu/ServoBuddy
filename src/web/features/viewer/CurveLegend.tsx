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
  return <div className="curve-frame">
    {series.length > 0 && <div className="curve-legend" role="group" aria-label="legend">
      {series.map(item => {
        const id = item.channelId;
        if (!id) return null;
        const style = styles.get(id);
        const marked = markerValue?.(id);
        const name = (item.name || id) + (marked != null && Number.isFinite(marked) ? " = " + marked : "");
        return <span key={id} data-highlight={focus===id} onMouseEnter={() => setFocus(id)} onMouseLeave={() => setFocus(undefined)}>
          <button type="button" aria-label={"show series " + name} aria-pressed={!style?.hidden}
            onFocus={() => setFocus(id)} onBlur={() => setFocus(undefined)}
            title={name}
            onContextMenu={e => {e.preventDefault(); e.stopPropagation(); setEditing(id);}}
            onClick={() => update(id, {hidden: !style?.hidden})}>
            <i style={{borderColor: item.color,
              borderTopStyle: (style?.dash ?? options.dash) ? "dashed" : "solid",
              borderTopWidth: style?.width ?? options.width ?? 1.2}}/>{name}
          </button>
        </span>;
      })}
    </div>}
    {editing && active && <div className="curve-style" role="group" aria-label="Curve style"
      onKeyDown={e => {if (e.key === "Escape") setEditing(undefined);}}>
      <strong>{active.name || editing}</strong>
      <input type="color" aria-label="curve color" value={active.color}
        onChange={e => recolor ? recolor(editing, e.target.value) : update(editing, {color:e.target.value})}/>
      <label>width <input type="range" min=".5" max="8" step=".1" value={current?.width ?? options.width ?? 1.2}
        onChange={e => update(editing, {width:e.target.valueAsNumber})}/></label>
      <select aria-label="curve line" value={(current?.dash ?? options.dash) ? "dash" : "solid"}
        onChange={e => update(editing, {dash:e.target.value === "dash"})}>
        <option value="solid">solid</option><option value="dash">dash</option>
      </select>
      <button onClick={() => update(editing, current?.hidden ? {color:undefined,width:undefined,dash:undefined} : undefined)}>Reset</button>
      <button onClick={() => setEditing(undefined)}>Done</button>
    </div>}
    {children(visible)}
  </div>;
}
