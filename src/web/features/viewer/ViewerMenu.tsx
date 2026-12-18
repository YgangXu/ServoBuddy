import {useRef, useState} from "react";

export function ViewerMenu({sampling}: {sampling: string}) {
  const [fontScale, setFontScale] = useState(1);
  const aboutRef = useRef<HTMLDialogElement>(null);
  const acquisitionRef = useRef<HTMLDialogElement>(null);
  const preferencesRef = useRef<HTMLDialogElement>(null);

  return (
    <div className="mcu-menu">
      <details>
        <summary>File</summary>
        <div className="mcu-menu-panel">
          <button type="button" disabled>New</button>
          <button type="button" disabled>Open</button>
          <button type="button" disabled>Save</button>
          <button type="button" disabled>Save As..</button>
          <button type="button" disabled>Quit</button>
        </div>
      </details>
      <details>
        <summary>Options</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => acquisitionRef.current?.showModal()}>
            Acquisition settings...
          </button>
        </div>
      </details>
      <details>
        <summary>Window</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => preferencesRef.current?.showModal()}>Preferences</button>
        </div>
      </details>
      <details>
        <summary>Help</summary>
        <div className="mcu-menu-panel">
          <button type="button" onClick={() => aboutRef.current?.showModal()}>About</button>
        </div>
      </details>
      <span className="mcu-sampling">sampling: {sampling}</span>

      <dialog className="mcu-dialog" ref={acquisitionRef}>
        <form method="dialog">
          <h2>Acqusition Settings</h2>
          <p className="mcu-field"><span>elf file</span><input disabled defaultValue="" placeholder="未选择 *.elf" /></p>
          <p className="mcu-field">
            <span>debug probe</span>
            <select disabled defaultValue="stlink">
              <option value="stlink">STLink</option>
              <option value="jlink">JLink</option>
            </select>
          </p>
          <p>当前采集走仿真器，不连接探针。</p>
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={preferencesRef}>
        <form method="dialog">
          <h2>Preferences</h2>
          <label className="mcu-field">
            font size
            <input
              type="range"
              min="0.8"
              max="1.6"
              step="0.05"
              value={fontScale}
              onChange={event => {
                const next = Number(event.target.value);
                setFontScale(next);
                document.documentElement.style.setProperty("--mcu-font", String(next));
              }}
            />
          </label>
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={aboutRef}>
        <form method="dialog">
          <h2>About</h2>
          <p>Var Viewer 与 Trace Viewer 按 MCUViewer 1.1.0 的两页布局。分析是 ServoBuddy 自己的页面。</p>
          <button type="submit">Done</button>
        </form>
      </dialog>
    </div>
  );
}
