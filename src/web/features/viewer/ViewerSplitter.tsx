import {useRef} from "react";

/** Local layout only. Resize the grid without rerendering live plots on every move. */
export function ViewerSplitter() {
  const pointer = useRef<number | null>(null);
  function resize(handle: HTMLElement, width: number) {
    const grid = handle.parentElement!;
    const px = Math.round(Math.max(220, Math.min(width, grid.clientWidth * .6)));
    grid.style.setProperty("--var-sidebar", px + "px");
  }

  return <div className="viewer-splitter" role="separator" tabIndex={0}
    aria-label="variable pane width" aria-orientation="vertical"
    title="Drag to resize the variable pane · double-click to reset"
    onPointerDown={event => {
      if (event.button !== 0 || pointer.current !== null) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
    }}
    onPointerUp={() => { pointer.current = null; }}
    onPointerCancel={() => { pointer.current = null; }}
    onLostPointerCapture={() => { pointer.current = null; }}
    onPointerMove={event => {
      if (pointer.current !== event.pointerId) return;
      const handle = event.currentTarget;
      resize(handle, event.clientX - handle.parentElement!.getBoundingClientRect().left - handle.offsetWidth / 2);
    }}
    onDoubleClick={event => event.currentTarget.parentElement!.style.removeProperty("--var-sidebar")}
    onKeyDown={event => {
      const handle = event.currentTarget;
      if (event.key === "Home") handle.parentElement!.style.removeProperty("--var-sidebar");
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        resize(handle, handle.previousElementSibling!.getBoundingClientRect().width + (event.key === "ArrowLeft" ? -16 : 16));
      } else return;
      event.preventDefault();
    }}
  />;
}
