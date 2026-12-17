/** Draggable dock splitters — port of classic analysis/layout.js resize handles. */

import type {PointerEvent as ReactPointerEvent} from "react";
import {useWorkspaceStore} from "@/core/workspace/store";
import {
  clampDockHeight,
  clampInspectorWidth,
  clampNavWidth,
} from "@/core/tool-runtime/presentation";

type ResizeKind = "nav" | "insp" | "dock";

function beginResize(
  kind: ResizeKind,
  event: ReactPointerEvent<HTMLDivElement>,
  origin: {nav: number; insp: number; dock: number},
  setSizes: (sizes: {navWidth?: number; inspectorWidth?: number; dockHeight?: number}) => void,
) {
  const handle = event.currentTarget;
  const startX = event.clientX;
  const startY = event.clientY;
  handle.setPointerCapture(event.pointerId);

  const move = (moveEvent: PointerEvent) => {
    if (kind === "nav") {
      setSizes({navWidth: clampNavWidth(origin.nav + (moveEvent.clientX - startX))});
    } else if (kind === "insp") {
      setSizes({inspectorWidth: clampInspectorWidth(origin.insp - (moveEvent.clientX - startX))});
    } else {
      setSizes({dockHeight: clampDockHeight(origin.dock - (moveEvent.clientY - startY))});
    }
  };
  const end = () => {
    handle.releasePointerCapture(event.pointerId);
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

export function LayoutSplitters() {
  const navWidth = useWorkspaceStore(state => state.navWidth);
  const inspectorWidth = useWorkspaceStore(state => state.inspectorWidth);
  const dockHeight = useWorkspaceStore(state => state.dockHeight);
  const setSizes = useWorkspaceStore(state => state.setSizes);

  const onPointerDown = (kind: ResizeKind) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    beginResize(kind, event, {
      nav: navWidth,
      insp: inspectorWidth,
      dock: dockHeight,
    }, setSizes);
  };

  return (
    <>
      <div
        className="split-v"
        data-resize="nav"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整导航宽度"
        aria-valuenow={navWidth}
        onPointerDown={onPointerDown("nav")}
      />
      <div
        className="split-v"
        data-resize="insp"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整检查器宽度"
        aria-valuenow={inspectorWidth}
        onPointerDown={onPointerDown("insp")}
      />
      <div
        className="split-h"
        data-resize="dock"
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整底部高度"
        aria-valuenow={dockHeight}
        onPointerDown={onPointerDown("dock")}
      />
    </>
  );
}
