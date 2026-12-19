import {useEffect, useRef} from "react";

/** Installed only while Var Viewer is mounted. Delegate to the same guarded buttons. */
export function useViewerKeys() {
  const viewer = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = viewer.current;
    if (!root) return;
    function handle(event: KeyboardEvent) {
      if (!root || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const key = event.key.toLowerCase();
      const command = event.ctrlKey || event.metaKey;
      const action = command && key === "o" ? "open" : command && key === "s" ? "save" :
        !command && key === " " ? "run" : null;
      if (!action) return;
      const shortcut = action === "open" || action === "save";
      if (!shortcut && target !== document.body && !root.contains(target)) return;
      if (target.isContentEditable || target.closest("input,textarea,select,[role=textbox]")) return;
      if (document.querySelector("dialog[open]")) return;
      if (!shortcut && root.querySelector('[role="menu"], .mcu-menu details[open]')) return;
      if (action === "run" && target.closest("button,summary,a,[role=separator]") &&
          !target.closest('[data-viewer-action="run"]')) return;
      const button = root.querySelector<HTMLButtonElement>('[data-viewer-action="' + action + '"]');
      if (!button) return;
      event.preventDefault();
      if (event.repeat || button.disabled) return;
      if (action === "open" || action === "save") {
        window.dispatchEvent(new CustomEvent("servobuddy-viewer-action", {detail: action}));
        return;
      }
      button.click();
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, []);
  return viewer;
}

/** Keyboard traversal and dismissal for the native details-based menu bar. */
export function useMenuBar(enabled: boolean) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = bar.current;
    if (!root || !enabled) return;
    const menus = () => Array.from(root.querySelectorAll<HTMLDetailsElement>(":scope > details"));
    const close = (except?: HTMLDetailsElement) => {
      for (const menu of menus()) if (menu !== except) menu.open = false;
    };
    function outside(event: Event) {
      if (!root?.contains(event.target as Node)) close();
    }
    function click(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const menu = target.closest("details");
      if (menu && target.closest("summary")) close(menu);
      if (target.closest(".mcu-menu-panel button")) close();
    }
    function keydown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const menu = target.closest("details");
      if (!menu) return;
      const key = event.key;
      if (key === "Escape") {
        close();
        menu.querySelector("summary")?.focus();
      } else if (key === "ArrowLeft" || key === "ArrowRight") {
        const list = menus();
        const next = list[(list.indexOf(menu) + list.length + (key === "ArrowLeft" ? -1 : 1)) % list.length];
        const opened = menu.open;
        close(next);
        next.open = opened;
        next.querySelector("summary")?.focus();
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        close(menu);
        menu.open = true;
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
        if (!items.length) return;
        const index = items.findIndex(button => button === target);
        const step = key === "ArrowUp" ? -1 : 1;
        items[index < 0 ? (step < 0 ? items.length - 1 : 0) : (index + step + items.length) % items.length].focus();
      } else return;
      event.preventDefault();
    }
    root.addEventListener("click",click);
    root.addEventListener("keydown",keydown);
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside);
    return () => {
      root.removeEventListener("click",click);
      root.removeEventListener("keydown",keydown);
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("focusin",outside);
    };
  }, [enabled]);
  return bar;
}
