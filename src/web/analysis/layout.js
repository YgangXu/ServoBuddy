/** Dock tabs, collapsible panels, and resizable split persistence. */

import {$} from "./util.js";

const LAYOUT_KEY = "servobuddy.workbench.layout.v1";
const DEFAULTS = {nav: 225, insp: 240, dock: 240, leftTab: "data", bottomTab: "results", dockCollapsed: false};

function readLayout() {
  try {
    return {...DEFAULTS, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}")};
  } catch {
    return {...DEFAULTS};
  }
}

function writeLayout(patch) {
  const next = {...readLayout(), ...patch};
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
  return next;
}

function applySizes(layout) {
  const root = $("workbench");
  if (!root) return;
  root.style.setProperty("--nav", `${layout.nav}px`);
  root.style.setProperty("--insp", `${layout.insp}px`);
  root.style.setProperty("--dock", layout.dockCollapsed ? "36px" : `${layout.dock}px`);
  root.dataset.dockCollapsed = layout.dockCollapsed ? "1" : "0";
}

function activateTab(group, name) {
  for (const button of document.querySelectorAll(`[data-tab-group="${group}"]`)) {
    const on = button.dataset.tab === name;
    button.setAttribute("aria-selected", on ? "true" : "false");
  }
  for (const panel of document.querySelectorAll(`[data-tab-panel-group="${group}"]`)) {
    panel.hidden = panel.dataset.tabPanel !== name;
  }
}

export function mountLayout() {
  const layout = readLayout();
  applySizes(layout);
  activateTab("left", layout.leftTab);
  activateTab("bottom", layout.bottomTab);

  for (const button of document.querySelectorAll("[data-tab-group]")) {
    button.addEventListener("click", () => {
      const group = button.dataset.tabGroup;
      const name = button.dataset.tab;
      activateTab(group, name);
      writeLayout(group === "left" ? {leftTab: name} : {bottomTab: name});
    });
  }

  const collapse = $("dock-collapse");
  if (collapse) {
    collapse.addEventListener("click", () => {
      const current = readLayout();
      applySizes(writeLayout({dockCollapsed: !current.dockCollapsed}));
    });
  }

  for (const panel of document.querySelectorAll("details[data-persist]")) {
    const key = `servobuddy.layout.${panel.dataset.persist}`;
    const stored = localStorage.getItem(key);
    if (stored !== null) panel.open = stored === "1";
    panel.addEventListener("toggle", () => localStorage.setItem(key, panel.open ? "1" : "0"));
  }

  for (const handle of document.querySelectorAll("[data-resize]")) {
    handle.addEventListener("pointerdown", event => beginResize(handle, event));
  }
}

function beginResize(handle, event) {
  const kind = handle.dataset.resize;
  const layout = readLayout();
  const startX = event.clientX;
  const startY = event.clientY;
  const origin = {...layout};
  handle.setPointerCapture(event.pointerId);

  const move = moveEvent => {
    if (kind === "nav") {
      applySizes(writeLayout({nav: Math.min(360, Math.max(160, origin.nav + (moveEvent.clientX - startX)))}));
    } else if (kind === "insp") {
      applySizes(writeLayout({insp: Math.min(420, Math.max(200, origin.insp - (moveEvent.clientX - startX)))}));
    } else if (kind === "dock") {
      const next = Math.min(420, Math.max(120, origin.dock - (moveEvent.clientY - startY)));
      applySizes(writeLayout({dock: next, dockCollapsed: false}));
    }
  };
  const end = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

export function showBottomTab(name) {
  activateTab("bottom", name);
  writeLayout({bottomTab: name, dockCollapsed: false});
  applySizes(readLayout());
}

export function showLeftTab(name) {
  activateTab("left", name);
  writeLayout({leftTab: name});
}
