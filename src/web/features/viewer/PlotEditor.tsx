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
            setNameError("Bar extent must be greater than zero"); return;
          }
          if ([options.xRange,options.yRange,options.alternateAxes?.xRange,options.alternateAxes?.yRange].some(r=>r && (!(r[0]<r[1]) || !Number.isFinite(r[1]-r[0])))) {
            setNameError("Axis maximum must be greater than the minimum"); return;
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
          <label>type:<select aria-label="type" value={options.mode} onChange={e => setOptions(switchMode(options, e.target.value as Mode))}>
            <option value="Curve">curve</option>
            <option value="Bar">bar</option>
            <option value="Table">table</option>
            <option value="XY">XY</option>
          </select></label>
          {options.mode === "XY" && <label>X-axis variable:
            <input aria-label="X-axis variable" value={channels.find(item => item.id === options.xId)?.name ?? options.xId}
              onChange={event => {
                const name = event.target.value;
                const match = channels.find(item => item.name === name || item.original === name);
                setOptions(old => ({...old, xId: match?.id ?? name}));
              }} />
          </label>}
          {options.mode === "XY" && <button type="button" onClick={()=>setPicking(true)}>select...</button>}
        </div>}
        {nameError ? <p role="alert">{nameError}</p> : null}
        <button type="submit">Done</button>
      </form>
    </dialog>
    {picking && <AxisVariablePicker rows={channels} selected={options.xId}
      choose={id=>setOptions(old=>({...old,xId:id}))} dismiss={()=>setPicking(false)}/>}
  </>);
}
