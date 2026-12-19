import {useEffect, useRef, useState} from "react";
import type {DisplayFrame, WaveformSeries} from "@/services/api/samples";
import type {Columns} from "@/features/monitor/useColumns";
import {numberText} from "./plotData";
import {indexSeconds} from "./useMeasurement";

type Hit = {index: number; x: number; right: boolean};
type Markers = {x0: number | null; x1: number | null};

export function SampleReadout({frame, columns, series, linked}: {
  frame: DisplayFrame; columns: Columns; series: WaveformSeries[]; linked?: Markers;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [hit, setHit] = useState<Hit | null>(null);
  useEffect(() => {
    const canvas = root.current?.parentElement?.querySelector("canvas");
    if (!canvas) return;
    let pending = 0;
    let next: Hit | null = null;
    function receive(event: Event) {
      next = (event as CustomEvent<Hit | null>).detail;
      if (!pending) pending = requestAnimationFrame(() => {
        pending = 0;
        setHit(next);
      });
    }
    setHit(null);
    canvas.addEventListener("viewer-sample", receive);
    return () => {
      canvas.removeEventListener("viewer-sample", receive);
      cancelAnimationFrame(pending);
    };
  }, [frame]);

  function value(id: string, index: number | null) {
    if (index == null || index < frame.first_sample_index || index > frame.last_sample_index) return NaN;
    return columns.data.get(id)?.[index - frame.first_sample_index] ?? NaN;
  }

  return <div ref={root} className="sample-readout">
    {hit && <i style={{left:hit.x}}/>}
    {(hit || linked) && series.length > 0 && <div className="sample-card"
      style={hit?.right ? {left:56} : {right:16}} aria-label={hit ? "hover readout" : "linked cursor readout"}>
      {hit && <strong>#{hit.index} · {numberText(indexSeconds(frame, hit.index))} s</strong>}
      {columns.error ? <span>samples unavailable</span> : series.map(item => {
        const id = item.channelId;
        if (!id) return null;
        const a = value(id, linked?.x0 ?? null), b = value(id, linked?.x1 ?? null);
        return <span key={id}><b style={{color:item.color}}>●</b> {item.name || id}　
          {hit ? numberText(value(id, hit.index)) : <>
            {linked?.x0 != null && "x0 " + numberText(a)}
            {linked?.x1 != null && " x1 " + numberText(b)}
            {linked?.x0 != null && linked?.x1 != null && " Δ " + numberText(b - a)}
          </>}
        </span>;
      })}
    </div>}
  </div>;
}
