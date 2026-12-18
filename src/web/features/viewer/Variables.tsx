import {useState} from "react";
import type {LiveMonitor} from "@/features/monitor/useLiveMonitor";
import {COLORS} from "@/services/api/samples";

interface Props {
  monitor: Pick<LiveMonitor, "variables" | "visibleIds" | "toggleVisible" | "selectChannel">;
  draggedChannel: {current: string | null};
}

export function Variables({monitor, draggedChannel}: Props) {
  const [query, setQuery] = useState("");
  const shown = monitor.variables.map((item, index) => ({...item, color: COLORS[index % COLORS.length]})).filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <h2>Variables</h2>
    <div className="stack">
      <button type="button" disabled title="变量来自 ELF 之后才能手工添加">Add variable</button>
      <button type="button" disabled title="先在 Acquisition settings 里选择 *.elf">Import variables from *.elf</button>
      <button type="button" disabled title="先在 Acquisition settings 里选择 *.elf">Update variable addresses</button>
      <label>
        search
        <input
          type="search"
          aria-label="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
      </label>
    </div>
    <table className="mcu-table">
      <thead>
        <tr><th>Name</th><th>Address</th><th>Type</th></tr>
      </thead>
      <tbody>
        {shown.map((item) => (
          <tr key={item.id}>
            <td>
              <span className="mcu-name">
                <input
                  type="checkbox"
                  aria-label={`显示 ${item.name}`}
                  checked={monitor.visibleIds.includes(item.id)}
                  onChange={() => monitor.toggleVisible(item.id)}
                />
                <span
                  className="mcu-swatch"
                  style={{background: item.color}}
                />
                <button
                  type="button"
                  draggable
                  onDragStart={event => {
                    event.dataTransfer.setData("text/plain", item.id);
                    event.dataTransfer.effectAllowed = "copy";
                    draggedChannel.current = item.id;
                  }}
                  onDragEnd={() => {
                    draggedChannel.current = null;
                  }}
                  onClick={() => monitor.selectChannel(item.id, false)}
                >
                  {item.name}
                </button>
              </span>
            </td>
            <td className="mcu-missing">NOT FOUND!</td>
            <td>f32</td>
          </tr>
        ))}
      </tbody>
    </table>
  </>;
}
