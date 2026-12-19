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
  const bar = useMenuBar(true);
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
  const [commit, setCommit] = useState("");
  const [copied, setCopied] = useState(false);
  function openAbout() {
    setCopied(false);
    aboutRef.current?.showModal();
    fetch("/api/v1/health")
      .then(response => response.ok ? response.json() : null)
      .then(info => { if (typeof info?.commit === "string") setCommit(info.commit); })
      .catch(() => {});
  }
  async function copyCommit() {
    if (!commit) return;
    try {
      await navigator.clipboard.writeText(commit);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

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
          <button type="button" disabled={locked} onClick={openAbout}>About</button>
        </div>
      </details>
      {sampling ? <span className="mcu-sampling">sampling: {sampling}</span> : null}

      <dialog className="mcu-dialog" ref={acquisitionRef} aria-label="Acquisition Settings" data-simulator={!!acquisition}>
        <form method="dialog">
          <h2>Acquisition Settings</h2>
          {acquisition ?? <><p className="mcu-field"><span>elf file</span><input disabled defaultValue="" placeholder="" /></p>
          <p className="mcu-field">
            <span>debug probe</span>
            <select disabled defaultValue="stlink">
              <option value="stlink">STLink</option>
              <option value="jlink">JLink</option>
            </select>
          </p>
          <p>Acquisition uses the simulator and does not connect a probe.</p></>}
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
              step={files ? "0.005" : "0.05"}
              value={fontScale}
              onChange={event => applyScale(event.target.valueAsNumber)}
            />
          </label>
          {files && <div className="scale-tools"><output>{fontScale.toFixed(2)}</output><output>{Math.round(fontScale*100)}%</output>
            <button type="button" onClick={()=>applyScale(1)}>Reset</button></div>}
          {scaleWarning && <p role="status">The browser could not save preferences. This change applies to the current page only.</p>}
          <button type="submit">Done</button>
        </form>
      </dialog>
      <dialog className="mcu-dialog mcu-about" ref={aboutRef} aria-label="About">
        <form method="dialog">
          <h2>About</h2>
          <p className="about-name">ServoBuddy</p>
          <p>version: 0.1.0</p>
          <p className="about-hash">
            <span>{commit || "—"}</span>
            <button type="button" onClick={() => { void copyCommit(); }} disabled={!commit}>copy</button>
          </p>
          {copied && <p role="status">Copied</p>}
          <p className="about-links">
            <a href="https://github.com/YgangXu/ServoBuddy/releases" target="_blank" rel="noreferrer">Releases</a>
          </p>
          {files && <p>Ctrl+O opens a project · Ctrl+S downloads the project · Space starts or stops acquisition</p>}
          <p>Var Viewer and Trace Viewer follow the MCUViewer 1.1.0 pages. Analysis is a ServoBuddy page.</p>
          <button type="submit" className="mcu-done">Done</button>
        </form>
      </dialog>
    </div>
  );
}
