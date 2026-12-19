import {useRef,useState,type PointerEvent,type ReactNode,type DragEvent} from "react";
import type {ViewerPlot} from "./plotTree";
import {exportImage} from "./plotImage";

type Box=NonNullable<ViewerPlot["box"]>;
interface Props {
  plot:ViewerPlot; index:number; children:ReactNode;
  free:boolean; selected:boolean; maximized:boolean;
  select:()=>void; edit:()=>void; duplicate:()=>void; maximize:()=>void;
  dragging:(name:string|null)=>void;
  move:(box:Box)=>void; drop:(e:DragEvent)=>void;
}

export function PlotTile({plot,index,children,free,selected,maximized,select,edit,duplicate,maximize,move,drop,dragging}:Props) {
  const ref=useRef<HTMLDivElement>(null);
  const [menu,setMenu]=useState(false);
  const [error,setError]=useState("");
  // Keep both caption buttons exposed when the preceding tile is raised.
  const box=plot.box??{x:10+index*104,y:10+index*42,w:490,h:290};
  function begin(event:PointerEvent<HTMLElement>,resize:boolean) {
    if(!free || event.button!==0 || (event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    const handle=event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    let next=box;
    handle.onpointermove=e=>{
      const dx=e.clientX-event.clientX,dy=e.clientY-event.clientY;
      next=resize ? {...box,w:Math.max(220,box.w+dx),h:Math.max(150,box.h+dy)}
        : {...box,x:Math.max(0,box.x+dx),y:Math.max(0,box.y+dy)};
      if(ref.current) Object.assign(ref.current.style,{left:next.x+"px",top:next.y+"px",width:next.w+"px",height:next.h+"px"});
    };
    handle.onlostpointercapture=()=>{
      handle.onpointermove=null; handle.onlostpointercapture=null; move(next);
    };
  }
  const image=()=>{ if(ref.current) void exportImage(ref.current,plot.name).catch(()=>setError("Export failed")); };
  return <div className="plot-canvas" ref={ref} data-selected={selected} data-mode={plot.options?.mode ?? "Curve"}
    style={{backgroundColor:plot.options?.background||"#ffffff",...(free?{
      position:"absolute",left:box.x,top:box.y,width:box.w,height:box.h,zIndex:selected?2:1
    }:{})}}
    onPointerDownCapture={e=>{
      const target = e.target as HTMLElement;
      // Selecting a different plot may move its caption before native drag starts.
      if (!selected && (!target.closest(".plot-caption") || (free && !target.closest("button")))) select();
      if (menu && !target.closest(".tile-menu")) setMenu(false);
    }}
    onContextMenu={e=>{e.preventDefault();select();setMenu(true);}}
    onDragOver={e=>{
      e.preventDefault();
      if (e.dataTransfer.types.includes("application/x-servobuddy-plot")) {
        e.dataTransfer.dropEffect = "move";
        e.currentTarget.dataset.reorder = "true";
      }
    }}
    onDragLeave={e=>{if (!e.currentTarget.contains(e.relatedTarget as Node|null)) delete e.currentTarget.dataset.reorder;}}
    onDrop={e=>{delete e.currentTarget.dataset.reorder;drop(e);}}>
    <div className="plot-caption" draggable={!free && !maximized}
      title={free ? "Drag to move the plot" : maximized ? "Double-click to edit properties" : "Drop onto a group to share · drop onto another plot to reorder · double-click to edit"}
      onDragStart={e=>{
        if (free || maximized) {e.preventDefault();return;}
        e.dataTransfer.setData("application/x-servobuddy-plot",plot.name);
        e.dataTransfer.effectAllowed="copyMove";
        dragging(plot.name);
      }}
      onDragEnd={()=>dragging(null)}
      onClick={()=>{if (!selected) select();}}
      onPointerDown={e=>begin(e,false)} onDoubleClick={edit}>
      <span>{plot.name}</span>
      {error}
    </div>
    {children}
    {free && <span className="tile-resize" title="Resize" onPointerDown={e=>begin(e,true)}/>}
  </div>;
}
