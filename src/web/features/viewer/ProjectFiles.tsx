import {useEffect, useRef, useState} from "react";
import {newProject, readProject, type Project} from "./project";

const draft = "servobuddy.viewer.v1";
const backupKey = draft + ".previous";
function previousProject() {
  try {
    const text = localStorage.getItem(backupKey);
    return text ? readProject(text) : null;
  } catch { return null; }
}
const historyKey = draft + ".recent";

export function restoreDraft() {
  try {
    const text = localStorage.getItem(draft);
    if (text) return {project:readProject(text), warning:""};
  } catch {
    const previous=previousProject() ?? recentProjects()[0];
    if(previous) return {project:previous,warning:"自动草稿损坏，已从备份或最近工程恢复"};
    return {project:newProject(), warning:"自动恢复失败，可从 File 打开最近工程或备份"};
  }
  return {project:newProject(), warning:""};
}

function recentProjects(): Project[] {
  try {
    const items = JSON.parse(localStorage.getItem(historyKey) || "[]");
    return items.slice(0,5).flatMap((p:unknown) => {
      try { return [readProject(JSON.stringify(p))]; } catch { return []; }
    });
  } catch { return []; }
}

interface Props {
  project: Project; warning:string;
  replace:(p:Project)=>void;
  rename:(name:string)=>void;
}
export function ProjectFiles({project, warning, replace, rename}:Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [previous] = useState(previousProject);
  const [recent,setRecent] = useState(recentProjects);
  const [status,setStatus] = useState(warning);
  useEffect(() => {
    try { localStorage.setItem(draft, JSON.stringify(project)); }
    catch { setStatus("无法自动保存，请下载工程文件"); }
  },[project]);

  function remember(p:Project) {
    const list = [p,...recent.filter(r=>r.name!==p.name)].slice(0,5);
    setRecent(list);
    try { localStorage.setItem(historyKey,JSON.stringify(list)); }
    catch { setStatus("最近工程存储空间不足"); }
  }
  function open(p:Project, creating=false) {
    try {
      const snapshot = JSON.stringify(project);
      readProject(snapshot);
      localStorage.setItem(backupKey,snapshot);
    } catch {
      if (!window.confirm("无法备份当前工程。继续切换将丢失未导出的修改，是否继续？")) return;
    }
    if (menu.current) menu.current.open=false;
    remember(creating ? project : p);
    replace(p);
  }
  function save(as:boolean) {
    const name = as ? window.prompt("另存工程",project.name)?.trim() : project.name;
    if (!name) return;
    try {
      const p = readProject(JSON.stringify({...project,name}));
      const blob = new Blob([JSON.stringify(p,null,2)], {type:"application/json"});
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = name.replace(/[^\p{L}\d._ -]/gu,"_")+".servo.json";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      if (as) rename(name);
      setStatus("已导出");
      remember(p);
      if (menu.current) menu.current.open=false;
    } catch (e) { setStatus(String(e)); }
  }
  return <>
    <details ref={menu}>
      <summary>File</summary>
      <div className="mcu-menu-panel">
        <button onClick={()=>{
          const name=window.prompt("新建工程","Untitled")?.trim();
          if (name && name.length<=128) { open(newProject(name),true); }
        }}>New</button>
        <button data-viewer-action="open" aria-keyshortcuts="Control+O Meta+O" onClick={()=>file.current?.click()}>
          Open <kbd aria-hidden="true">Ctrl+O</kbd>
        </button>
        <button data-viewer-action="save" aria-keyshortcuts="Control+S Meta+S" onClick={()=>save(false)}>
          Save <kbd aria-hidden="true">Ctrl+S</kbd>
        </button>
        <button onClick={()=>save(true)}>Save As…</button>
        {previous && <button onClick={()=>open(previous)}>恢复切换前工程 · {previous.name}</button>}
        {recent.length>0 && <small>最近工程</small>}
        {recent.map(p=><button key={p.name} onClick={()=>open(p)}>{p.name}</button>)}
      </div>
    </details>
    <input type="file" hidden aria-label="打开工程文件" accept=".json" ref={file} onChange={async e=>{
      const f=e.target.files?.[0]; e.target.value="";
      if (!f) return;
      try {
        if (f.size>8000000) throw new Error("工程文件过大");
        open(readProject(await f.text()));
      } catch (err) { setStatus("打开失败 · "+String(err)); }
    }}/>
    <strong className="project-title" title={project.name}>{project.name}</strong>
    {status && <button title="关闭提示" onClick={()=>setStatus("")}>{status}</button>}
  </>;
}
