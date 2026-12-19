import {useEffect, useRef, useState} from "react";
import {readProjectFile, writeMcuConfig} from "./mcuConfig";
import {defaultTrace, newProject, readProject, type Project} from "./project";

const draft = "servobuddy.viewer.v1";
const backupKey = draft + ".previous";
function previousProject() {
  try {
    const text = localStorage.getItem(backupKey);
    return text ? readProject(text) : null;
  } catch { return null; }
}

export function restoreDraft() {
  try {
    const text = localStorage.getItem(draft);
    if (text) return {project:readProject(text), warning:""};
  } catch {
    const previous=previousProject();
    if(previous) return {project:previous,warning:"The draft was damaged and restored from the backup"};
    return {project:newProject(), warning:"Automatic restore failed. Open a project from File."};
  }
  return {project:newProject(), warning:""};
}

interface Props {
  project: Project; warning:string;
  replace:(p:Project)=>void;
  rename:(name:string)=>void;
}
export function ProjectFiles({project, warning, replace, rename}:Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const askBox = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const saved = useRef(false);
  const saveRef = useRef<(as:boolean)=>boolean>(() => false);
  const [status,setStatus] = useState(warning);
  const [ask,setAsk] = useState<null | ((choice: "yes" | "no" | "cancel") => void)>(null);
  useEffect(() => {
    if (ask) askBox.current?.showModal();
  }, [ask]);
  useEffect(() => {
    const onAction = (event: Event) => {
      const action = (event as CustomEvent).detail;
      if (action === "open") file.current?.click();
      if (action === "save") saveRef.current(false);
    };
    window.addEventListener("servobuddy-viewer-action", onAction);
    return () => window.removeEventListener("servobuddy-viewer-action", onAction);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(draft, JSON.stringify(project)); }
    catch { setStatus("Could not autosave. Download the project file."); }
    saved.current = false;
  },[project]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (!dirty() || saved.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [project]);

  function rememberBackup() {
    try {
      const snapshot = JSON.stringify(project);
      readProject(snapshot);
      localStorage.setItem(backupKey,snapshot);
      return true;
    } catch {
      return window.confirm("Could not back up the current project. Continue and lose unsaved changes?");
    }
  }
  function open(p:Project) {
    if (!rememberBackup()) return;
    if (menu.current) menu.current.open=false;
    replace(p);
  }
  function dirty() {
    return Boolean(project.elfName || project.elfPath || project.symbols.length || Object.keys(project.variables).length
      || JSON.stringify(project.trace) !== JSON.stringify(defaultTrace())
      || project.tree.groups.some(group => group.name !== "new group0" || group.plots.some(plot => plot.name !== "new plot0")));
  }
  function save(as:boolean) {
    const suggested = project.fileKind === "cfg" ? project.name + ".cfg" : project.name;
    const typed = as ? window.prompt("Save As..", suggested)?.trim() : suggested;
    if (!typed) return false;
    const cfg = /\.cfg$/i.test(typed) || (!as && project.fileKind === "cfg");
    const name = typed.replace(/\.(cfg|servo\.json|json)$/i, "");
    if (!name) return false;
    try {
      const next = readProject(JSON.stringify({...project, name, fileKind: cfg ? "cfg" : "json"}));
      const blob = cfg
        ? new Blob([writeMcuConfig(next)], {type:"text/plain"})
        : new Blob([JSON.stringify(next,null,2)], {type:"application/json"});
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = name.replace(/[^\p{L}\d._ -]/gu,"_") + (cfg ? ".cfg" : ".servo.json");
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      if (as) rename(name);
      if ((cfg ? "cfg" : "json") !== project.fileKind) {
        replace({...project, name: as ? name : project.name, fileKind: cfg ? "cfg" : "json"});
      }
      saved.current = true;
      setStatus("Saving successful!");
      if (menu.current) menu.current.open=false;
      return true;
    } catch (error) { setStatus(String(error)); return false; }
  }
  saveRef.current = save;
  function askSave() {
    if (!dirty()) return Promise.resolve("skip" as const);
    return new Promise<"saved" | "skip" | "cancel">(resolve => {
      setAsk(() => (choice: "yes" | "no" | "cancel") => {
        setAsk(null);
        if (choice === "cancel") resolve("cancel");
        else if (choice === "no") resolve("skip");
        else resolve(save(false) ? "saved" : "cancel");
      });
    });
  }
  return <>
    <details ref={menu}>
      <summary>File</summary>
      <div className="mcu-menu-panel">
        <button onClick={()=>{
          void askSave().then(answer => { if (answer !== "cancel") open(newProject("Untitled")); });
        }}>New</button>
        <button data-viewer-action="open" aria-keyshortcuts="Control+O Meta+O" onClick={()=>file.current?.click()}>
          Open <kbd aria-hidden="true">Ctrl+O</kbd>
        </button>
        <button data-viewer-action="save" aria-keyshortcuts="Control+S Meta+S" onClick={()=>save(false)}>
          Save <kbd aria-hidden="true">Ctrl+S</kbd>
        </button>
        <button onClick={()=>save(true)}>Save As..</button>
        <button onClick={()=>{
          void askSave().then(answer => { if (answer !== "cancel") window.close(); });
        }}>Quit</button>
      </div>
    </details>
    {ask && <dialog className="mcu-dialog" ref={askBox} aria-label="Save?"
      onCancel={event => { event.preventDefault(); ask("cancel"); }}>
      <p>Do you want to save the current config?</p>
      <button type="button" onClick={() => ask("yes")}>Yes</button>
      <button type="button" onClick={() => ask("no")}>No</button>
      <button type="button" onClick={() => ask("cancel")}>Cancel</button>
    </dialog>}
    <input type="file" hidden aria-label="Open project file" accept=".json,.cfg,.servo.json" ref={file} onChange={async e=>{
      const chosen=e.target.files?.[0]; e.target.value="";
      if (!chosen) return;
      try {
        if (chosen.size>8000000) throw new Error("Project file is too large");
        open(readProjectFile(chosen.name, await chosen.text()));
        saved.current = true;
      } catch (err) { setStatus("Open failed · "+String(err)); }
    }}/>
    <strong className="project-title" title={project.name}>{project.name}</strong>
    {status && <button title="Dismiss" onClick={()=>setStatus("")}>{status}</button>}
  </>;
}
