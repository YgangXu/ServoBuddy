import {useEffect, useRef, useState} from "react";
import type {Mode, Options} from "./plotData";
import type {MonitorVariable} from "@/features/monitor/api";

export interface EditTarget {kind: "plot" | "group"; from: string; options: Options}

interface Props {
  editor: EditTarget;
  statOptions: readonly MonitorVariable[];
  save: (name: string, options: Options) => string | null;
  close: () => void;
}

export function PlotEditor({editor, statOptions, save, close}: Props) {
  const editRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(editor.from);
  const [options, setOptions] = useState(editor.options);
  const [nameError, setNameError] = useState("");
  useEffect(() => { editRef.current?.showModal(); }, []);
  return (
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
          <label>图形类型<select value={options.mode} onChange={e => setOptions({...options, mode:e.target.value as Mode})}>
            {["Curve", "Bar", "Table", "XY"].map(type => <option key={type}>{type}</option>)}
          </select></label>
          {options.mode === "XY" && <label>X 轴<select value={options.xId} onChange={e => setOptions({...options, xId:e.target.value})}>
            <option value="">首个通道</option>
            {statOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
          {(options.mode === "Curve" || options.mode === "XY") && <label>
            <input type="checkbox" checked={options.grid} onChange={e => setOptions({...options, grid:e.target.checked})} />显示网格
          </label>}
        </div>}
        {nameError ? <p role="alert">{nameError}</p> : null}
        <button type="submit">Done</button>
      </form>
    </dialog>
  );
}
