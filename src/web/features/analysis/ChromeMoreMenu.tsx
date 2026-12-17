/** Overflow menu for low-frequency workbench chrome actions. */

import {useEffect, useRef, useState, type ReactNode} from "react";

export function ChromeMoreMenu({
  label = "更多",
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  return (
    <div className={`chrome-more${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="chrome-more-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(value => !value)}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="chrome-more-panel" role="menu" aria-label={label}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
