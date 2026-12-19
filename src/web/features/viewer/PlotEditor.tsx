import {useEffect, useRef, useState} from "react";
import {switchMode, type Mode, type Options} from "./plotData";
import type {VariableRow} from "./variableModel";
import {AxisVariablePicker} from "./AxisVariablePicker";

export interface EditTarget {kind: "plot" | "group"; from: string; options: Options}

interface Props {
  editor: EditTarget;
  channels: readonly VariableRow[];
  save: (name: string, options: Options) => string | null;
  close: () => void;
}

export function PlotEditor({editor, channels, save, close}: Props) {
  const [picking,setPicking] = useState(false);
  const editRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(editor.from);
  const [options, setOptions] = useState(editor.options);
  const [nameError, setNameError] = useState("");
  useEffect(() => { editRef.current?.showModal(); }, []);
  return (<>
    <dialog
      className="mcu-dialog"
      ref={editRef}
      aria-label={editor?.kind === "group" ? "Group Edit" : "Plot Edit"}
      onClose={() => close()}
    >
      <form
        method="dialog"
        onSubmit={event => {
          event.preventDefault();
          if (options.barExtent != null && (!Number.isFinite(options.barExtent) || options.barExtent <= 0)) {
            setNameError("柱状图量程必须大于零"); return;
          }
          if ([options.xRange,options.yRange,options.alternateAxes?.xRange,options.alternateAxes?.yRange].some(r=>r && (!(r[0]<r[1]) || !Number.isFinite(r[1]-r[0])))) {
            setNameError("坐标轴上限必须大于下限"); return;
          }
          const error = save(draft.trim() || editor.from, options);
          if (error) setNameError(error);
          else editRef.current?.close();
        }}
      >
        <h2>{editor?.kind === "group" ? "Group Edit" : "Plot Edit"}</h2>
        <label>
          name:
          <input
            aria-label="name"
            value={draft}
            onChange={event => {
              setDraft(event.target.value);
              setNameError("");
            }}
          />
        </label>
        {editor?.kind === "plot" && <div className="plot-fields">
          <label>图形类型<select value={options.mode} onChange={e => setOptions(switchMode(options, e.target.value as Mode))}>
            {["Curve", "Bar", "Table", "XY"].map(type => <option key={type}>{type}</option>)}
          </select></label>
          {options.mode === "Bar" && <>
            <label><input type="checkbox" checked={options.barExtent == null}
              onChange={e=>setOptions({...options,barExtent:e.target.checked ? undefined : 1})}/>自动量程</label>
            {options.barExtent != null && <label>对称量程 ±
              <input type="number" min="1e-12" step="any" required value={options.barExtent}
                onChange={e=>setOptions({...options,barExtent:Number(e.target.value)})}/>
            </label>}
          </>}
          {options.mode === "XY" && <label><input type="checkbox" checked={!!options.trajectory}
            onChange={e=>setOptions({...options,trajectory:e.target.checked})}/>连接轨迹</label>}
          {options.mode === "XY" && <label>X 轴<select value={options.xId} onChange={e => setOptions({...options, xId:e.target.value})}>
            <option value="">首个通道</option>
            {channels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
          {options.mode === "XY" && <button type="button" onClick={()=>setPicking(true)}>select...</button>}
          {(options.mode === "Curve" || options.mode === "XY") && <label>
            <input type="checkbox" checked={options.grid} onChange={e => setOptions({...options, grid:e.target.checked})} />显示网格
          </label>}
          <label>背景<input type="color" value={options.background||"#ffffff"} onChange={e=>setOptions({...options,background:e.target.value})}/></label>
          {["Curve","XY"].includes(options.mode) && <>
            <label>线宽<input type="number" min="0.5" max="8" step="0.1" required value={options.width??(options.mode==="XY"?2.6:1.2)}
              onChange={e=>setOptions({...options,width:Number(e.target.value)})}/></label>
            {options.mode==="Curve" && <label><input type="checkbox" checked={!!options.dash}
              onChange={e=>setOptions({...options,dash:e.target.checked})}/>虚线</label>}
            {(["xRange","yRange"] as const).map(key=>{
              const range=options[key];
              return <div className="axis-edit" key={key}>
                <label><input type="checkbox" checked={!range}
                  onChange={e=>setOptions({...options,[key]:e.target.checked?undefined:[0,1]})}/>
                  {key==="xRange"?(options.mode==="Curve"?"时间范围 (s)":"X 范围"):"Y 范围"} 自动</label>
                {range && [0,1].map(i=><input key={i} aria-label={key+(i?" 上限":" 下限")} type="number" step="any" required
                  value={range[i]} onChange={e=>{
                    const next=[...range]; next[i]=Number(e.target.value); setOptions({...options,[key]:next});
                  }}/>)}
              </div>;
            })}
          </>}
        </div>}
        {nameError ? <p role="alert">{nameError}</p> : null}
        <button type="submit">Done</button>
      </form>
    </dialog>
    {picking && <AxisVariablePicker rows={channels} selected={options.xId}
      choose={id=>setOptions(old=>({...old,xId:id}))} dismiss={()=>setPicking(false)}/>}
  </>);
}
