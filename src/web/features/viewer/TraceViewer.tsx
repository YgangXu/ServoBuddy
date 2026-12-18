import {ViewerMenu} from "./ViewerMenu";

const TRACE_CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "CH8", "CH9"];
const TRACE_TYPES = ["uint8_t", "int8_t", "uint16_t", "int16_t", "uint32_t", "int32_t", "float"];

export function TraceViewer() {
  return (
    <section className="mcu-page" aria-label="Trace Viewer">
      <ViewerMenu sampling="— Hz" />
      <div className="mcu-body">
        <aside className="mcu-side">
          <button type="button" className="mcu-run is-stopped" disabled>
            STOPPED
          </button>
          <h2>Settings</h2>
          <div className="stack">
            <label className="mcu-field">
              core frequency [kHz]
              <input aria-label="core frequency" disabled defaultValue="160000" />
            </label>
            <label className="mcu-field">
              trace prescaler
              <input aria-label="trace prescaler" disabled defaultValue="80" />
            </label>
            <label className="mcu-field">
              trigger channel
              <select aria-label="trigger channel" disabled defaultValue="OFF">
                <option>OFF</option>
                {TRACE_CHANNELS.map(channel => <option key={channel}>{channel}</option>)}
              </select>
            </label>
            <label className="mcu-field">
              trigger level
              <input aria-label="trigger level" disabled defaultValue="0" />
            </label>
            <label className="mcu-field">
              should reset
              <input aria-label="should reset" type="checkbox" disabled />
            </label>
          </div>
          <h2>Indicators</h2>
          <ul className="mcu-indicators">
            {[
              ["frames total", "0"],
              ["sleep cycles", "0"],
              ["error frames total", "0"],
              ["error frames in view", "0"],
              ["delayed timestamp 1", "0"],
              ["delayed timestamp 2", "0"],
              ["delayed timestamp 3", "0"],
              ["delayed timestamp 3 in view", "0"],
            ].map(([label, value]) => (
              <li key={label}><span>{label}:</span><span>{value}</span></li>
            ))}
          </ul>
          <h2>Channels</h2>
          <div className="mcu-plot-tree">
            <ul className="mcu-groups">
              {TRACE_CHANNELS.map(channel => (
                <li key={channel}>
                  <label>
                    <input type="checkbox" disabled aria-label={`trace ${channel}`} />
                    {channel}
                  </label>
                </li>
              ))}
            </ul>
            <div className="stack">
              <label className="mcu-field">alias <input aria-label="alias" disabled defaultValue="" /></label>
              <label className="mcu-field">
                domain
                <select aria-label="domain" disabled defaultValue="analog">
                  <option>analog</option>
                  <option>digital</option>
                </select>
              </label>
              <label className="mcu-field">
                type
                <select aria-label="type" disabled defaultValue="float">
                  {TRACE_TYPES.map(type => <option key={type}>{type}</option>)}
                </select>
              </label>
              <label>
                markers
                <input type="checkbox" aria-label="trace markers" disabled />
              </label>
            </div>
          </div>
        </aside>
        <section className="mcu-plots" aria-label="Trace Plots">
          <h2>Trace Plots</h2>
          <p className="mcu-empty">Trace Viewer 还没有 SWO 数据。这一页只按 MCUViewer 1.1.0 放设置、指标和通道。</p>
        </section>
      </div>
    </section>
  );
}
