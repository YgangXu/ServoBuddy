import {useMenuBar} from "./useViewerKeys";
import {useEffect, type ReactNode, useRef, useState} from "react";

const scaleKey = "servobuddy.viewer.fontScale";
function readScale() {
  try {
    const n = Number(localStorage.getItem(scaleKey));
    if (n >= .8 && n <= 2) return n;
  } catch { /* Browser storage may be disabled. */ }
  return 1;
}

export function ViewerMenu({sampling, files, acquisition, tools, windowTools, locked}: {sampling: string; files?: ReactNode; acquisition?: ReactNode; tools?: ReactNode; windowTools?: ReactNode; locked?: boolean}) {
  const bar = useMenuBar(!!files);
  const [fontScale, setFontScale] = useState(files ? readScale : () => 1);
  const [scaleWarning,setScaleWarning] = useState(false);
  useEffect(()=>{
    const page = bar.current?.closest<HTMLElement>(".mcu-page");
    page?.style.setProperty("--mcu-font",String(fontScale));
  },[fontScale,bar]);
  function applyScale(scale:number) {
    setFontScale(scale);
    if (!files) return;
    try { localStorage.setItem(scaleKey,String(scale)); setScaleWarning(false); }
    catch { setScaleWarning(true); }
  }
  const aboutRef = useRef<HTMLDialogElement>(null);
  const acquisitionRef = useRef<HTMLDialogElement>(null);
  const preferencesRef = useRef<HTMLDialogElement>(null);

  return (
    <div className="mcu-menu" ref={bar}>
      {files}
      <details>
        <summary>Options</summary>
        <div className="mcu-menu-panel">
          <button type="button" disabled={locked} onClick={() => acquisitionRef.current?.showModal()}>
            Acquisition settings...
          </button>
          {tools}
        </div>
      </details>
      <details>
        <summary>Window</summary>
        <div className="mcu-menu-panel">
          <button type="button" disabled={locked} onClick={() => preferencesRef.current?.showModal()}>Preferences</button>
          {windowTools}
        </div>
      </details>
      <details>
        <summary>Help</summary>
        <div className="mcu-menu-panel">
          <button type="button" disabled={locked} onClick={() => aboutRef.current?.showModal()}>About</button>
        </div>
      </details>
      <span className="mcu-sampling">sampling: {sampling}</span>

      <dialog className="mcu-dialog" ref={acquisitionRef} aria-label="Acquisition Settings" data-simulator={!!acquisition}>
        <form method="dialog">
          <h2>Acquisition Settings</h2>
          {acquisition ?? <><p className="mcu-field"><span>elf file</span><input disabled defaultValue="" placeholder="未选择 *.elf" /></p>
          <p className="mcu-field">
            <span>debug probe</span>
            <select disabled defaultValue="stlink">
              <option value="stlink">STLink</option>
              <option value="jlink">JLink</option>
            </select>
          </p>
          <p>当前采集走仿真器，不连接探针。</p></>}
          <button type="submit" className="mcu-done">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={preferencesRef} aria-label="Preferences">
        <form method="dialog">
          <h2>Preferences</h2>
          <label className="mcu-field">
            font size
            <input
              type="range"
              min="0.8"
              max={files ? 2 : 1.6}
              step="0.05"
              value={fontScale}
              onChange={event => applyScale(event.target.valueAsNumber)}
            />
          </label>
          {files && <div className="scale-tools"><output>{Math.round(fontScale*100)}%</output>
            <button type="button" onClick={()=>applyScale(1)}>恢复默认</button></div>}
          {scaleWarning && <p role="status">浏览器无法保存偏好，本次调整仅在当前页面有效。</p>}
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog" ref={aboutRef}>
        <form method="dialog">
          <h2>About</h2>
          {files && <p>Ctrl+O 打开工程 · Ctrl+S 下载工程 · 空格键启停仿真采集</p>}
          <p>Var Viewer 与 Trace Viewer 按 MCUViewer 1.1.0 的两页布局。分析是 ServoBuddy 自己的页面。</p>
          <button type="submit">Done</button>
        </form>
      </dialog>
    </div>
  );
}
