import {useEffect, useRef, useState} from "react";
import {foundAddress,type VariableRow} from "./variableModel";

interface Props {
  rows: readonly VariableRow[];
  selected: string;
  choose: (id: string) => void;
  dismiss: () => void;
}

export function AxisVariablePicker({rows,selected,choose,dismiss}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query,setQuery] = useState("");
  const [id,setId] = useState(selected);
  const term = query.trim().toLowerCase();
  const shown = rows.filter(r => [r.name,r.original,r.address].some(v=>v.toLowerCase().includes(term)));
  const match = shown.find(r=>r.id === id) ?? (shown.length === 1 ? shown[0] : undefined);
  useEffect(()=>{
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  },[]);
  function accept(value: string) {
    choose(value);
    dialog.current?.close();
  }
  return <dialog ref={dialog} aria-label="Select Variables" className="mcu-dialog axis-picker" onClose={dismiss}>
    <form onSubmit={e=>{e.preventDefault(); if (match) accept(match.id);}}>
      <h2>Select Variables</h2>
      <label>search <input type="search" value={query}
        onChange={e=>setQuery(e.target.value)}/></label>
      <div className="axis-results">
        <table>
          <thead><tr><th>Name</th><th>Address</th></tr></thead>
          <tbody>{shown.map(row=><tr key={row.id} data-active={match?.id===row.id}
            onClick={()=>setId(row.id)} onDoubleClick={()=>accept(row.id)}>
            <td><button type="button" aria-pressed={match?.id===row.id} title={row.original}
              onClick={()=>setId(row.id)}>{row.name}</button></td>
            <td>{foundAddress(row)}</td>
          </tr>)}</tbody>
        </table>
        {!shown.length && <p>No matching variables</p>}
      </div>
      <footer><button disabled={!match} type="submit">Done</button></footer>
    </form>
  </dialog>;
}
