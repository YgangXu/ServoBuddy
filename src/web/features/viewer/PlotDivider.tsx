import {useRef, type PointerEvent} from "react";
import type {ViewerPlot, SplitKey} from "./plotTree";

export function tracks(key: SplitKey, weights: number[]) {
  const minimum = key === "rowWeight" ? 260 : 170;
  return weights.map(weight => "minmax(" + minimum + "px," + weight + "fr)").join(" 7px ");
}

interface Props {
  axis: SplitKey;
  plots: ViewerPlot[];
  index: number;
  save: (sizes: Map<string,number>) => void;
}

export function PlotDivider({axis, plots, index, save}: Props) {
  const row = axis === "rowWeight";
  const property = row ? "gridTemplateColumns" : "gridTemplateRows";
  const drag = useRef<{id:number; start:number; sizes:number[]; result?:number[]} | null>(null);
  function dimensions(el: HTMLElement) {
    return Array.from(el.parentElement!.querySelectorAll<HTMLElement>(":scope > .plot-canvas"),
      tile => tile.getBoundingClientRect()[row ? "width" : "height"]);
  }
  function adjust(sizes: number[], delta: number) {
    const minimum = row ? 260 : 170;
    const shift = Math.max(minimum - sizes[index], Math.min(delta, sizes[index+1] - minimum));
    const next = sizes.slice();
    next[index] += shift;
    next[index+1] -= shift;
    const mean = next.reduce((a,b) => a+b, 0) / next.length;
    return next.map(n => n / mean);
  }
  function commit(weights: number[]) {
    save(new Map(plots.map((plot,i) => [plot.name, weights[i]])));
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.parentElement!.style[property] = tracks(axis, plots.map(p => p[axis] ?? 1));
    if (!cancel && state.result) commit(state.result);
  }
  return <div role="separator" tabIndex={0} className="plot-divider"
    aria-label={plots[index].name + " and " + plots[index+1].name}
    aria-orientation={row ? "vertical" : "horizontal"}
    title="Drag to resize neighboring plots · double-click to equalize"
    onPointerDown={e => {
      if (e.button !== 0 || drag.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {id:e.pointerId, start:row ? e.clientX : e.clientY, sizes:dimensions(e.currentTarget)};
    }}
    onPointerMove={e => {
      const state = drag.current;
      if (!state || state.id !== e.pointerId) return;
      state.result = adjust(state.sizes, (row ? e.clientX : e.clientY) - state.start);
      e.currentTarget.parentElement!.style[property] = tracks(axis,state.result);
    }}
    onPointerUp={e => finish(e)} onPointerCancel={e => finish(e,true)}
    onLostPointerCapture={e => finish(e,true)}
    onDoubleClick={() => commit(plots.map(() => 1))}
    onKeyDown={e => {
      const keys = row ? ["ArrowLeft","ArrowRight"] : ["ArrowUp","ArrowDown"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      commit(adjust(dimensions(e.currentTarget), e.key === keys[0] ? -16 : 16));
    }}
  />;
}
