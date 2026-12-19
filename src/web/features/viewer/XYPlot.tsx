import {useEffect, useMemo, useRef, useState} from "react";
import type {WaveformSeries} from "@/services/api/samples";
import {numberText, xyPath, type Options} from "./plotData";

type Row = WaveformSeries & {values:number[]};
const home = {zoom:1, x:0, y:0};

export function XYPlot({name,options,x,ys}: {name:string; options:Options; x:Row; ys:Row[]}) {
  const [view,setView] = useState(home);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{id:number; x:number; y:number; view:typeof home} | null>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    function wheel(e:WheelEvent) {
      const box = el!.getBoundingClientRect();
      const u = ((e.clientX-box.left)*600/box.width-72)/510;
      const v = ((e.clientY-box.top)*240/box.height-10)/202;
      if (u<0 || u>1 || v<0 || v>1 || !e.deltaY) return;
      e.preventDefault();
      if (drag.current) return;
      setView(old => {
        const zoom=Math.max(1,Math.min(64,old.zoom*(e.deltaY<0?1.25:.8)));
        const delta=1/old.zoom-1/zoom;
        return {zoom,x:old.x+(u-.5)*delta,y:old.y+(.5-v)*delta};
      });
    }
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>el.removeEventListener("wheel",wheel);
  },[]);
  const bounds = useMemo(() => {
    let left=Infinity, right=-Infinity, bottom=Infinity, top=-Infinity;
    const tracks = ys.map(row=>{
      let count=0;
      for (let i=0; i<Math.min(x.values.length,row.values.length); i++) {
        const a=x.values[i], b=row.values[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        left=Math.min(left,a); right=Math.max(right,a);
        bottom=Math.min(bottom,b); top=Math.max(top,b);
        count++;
      }
      return {row,count};
    });
    return {tracks,left,right,bottom,top};
  },[x,ys]);
  const {tracks,left,right,bottom,top}=bounds;
  const valid=left<=right;
  const [xmin,xmax] = options.xRange ?? (valid ? [left,right] : [-1,10]);
  const [ymin,ymax] = options.yRange ?? (valid ? [bottom,top] : [-0.1,0.1]);
  const sx=(xmax-xmin || 1)*(options.xRange || !valid ? 1 : 1.08);
  const sy=(ymax-ymin || 1)*(options.yRange || !valid ? 1 : 1.08);
  const cx=xmin/2+xmax/2+view.x*sx, cy=ymin/2+ymax/2+view.y*sy;
  const dx=sx/(2*view.zoom), dy=sy/(2*view.zoom);
  return <div className="value-xy">
    {!valid && <span>No paired samples</span>}
    <svg ref={svg} role="img" aria-label={name} viewBox="0 0 600 240" preserveAspectRatio="none"
      data-zoom={view.zoom} data-x-label={x.name}
      style={{touchAction:"none",cursor:"grab"}} onDoubleClick={()=>setView(home)}
      onPointerDown={e=>{
        if (!valid || e.button!==0 || drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,view};
      }}
      onPointerMove={e=>{
        const start=drag.current;
        if (!start || start.id!==e.pointerId) return;
        const box=e.currentTarget.getBoundingClientRect();
        setView({...start.view,
          x:start.view.x-(e.clientX-start.x)*600/(510*box.width*start.view.zoom),
          y:start.view.y+(e.clientY-start.y)*240/(202*box.height*start.view.zoom)});
      }}
      onLostPointerCapture={()=>{drag.current=null;}}>
      <svg x="72" y="10" width="510" height="202" overflow="hidden">
        {options.grid && [0,1,2,3,4].map(i=><path key={i} stroke="#dae5f1" d={`M${i*127.5} 0v202 M0 ${i*50.5}h510`}/>)}
        {tracks.map(({row,count})=><path key={row.channelId} data-pairs={count} stroke={row.color}
          strokeLinecap="round" strokeWidth={options.width??2.6} fill="none"
          d={xyPath(x.values,row.values,a=>255+(a-cx)*255/dx,b=>101-(b-cy)*101/dy,!!options.trajectory)}/>)}
        {tracks.flatMap(({row}) => row.values.flatMap((value, index) => {
          const axis = x.values[index];
          if (!Number.isFinite(axis) || !Number.isFinite(value)) return [];
          const px = 255 + (axis - cx) * 255 / dx;
          const py = 101 - (value - cy) * 101 / dy;
          if (!Number.isFinite(px) || !Number.isFinite(py)) return [];
          return [<circle key={row.channelId + ":" + index} cx={px} cy={py} r={2} fill={row.color}/>];
        }))}
      </svg>
      {[0,1,2,3,4].map(i=><g key={i} fontSize="11" fill="#49617c">
        <text x="67" y={14+i*50.5} textAnchor="end">{numberText(cy+dy*(1-i/2))}</text>
        <text x={72+i*127.5} y="222" textAnchor={i===4?"end":"middle"}>{numberText(cx+dx*(i/2-1))}</text>
      </g>)}
      {x.name ? <text x="327" y="236" textAnchor="middle" fontSize="11" fill="#49617c">{x.name}</text> : null}
      {ys.map((row, index) => <text key={row.channelId} x="574" y={24 + index * 14} textAnchor="end" fontSize="11" fill={row.color}>{row.name}</text>)}
    </svg>
  </div>;
}
