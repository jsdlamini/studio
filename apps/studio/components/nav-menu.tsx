"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import styles from "./nav-menu.module.css";

/** The links of the top bar. On a phone they fold away behind a button. The bar
 *  around it must be positioned, because the open menu hangs from its lower edge. */
export default function NavMenu({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const onPress = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!nav.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPress); };
  }, [open]);

  return (
    <>
      <button ref={button} type="button" className={`${styles.button} ${open ? styles.open : ""}`} aria-expanded={open} aria-controls={id} aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className={styles.lines}><span /><span /><span /></span>
      </button>
      <nav ref={nav} id={id} aria-label={label} className={`${styles.nav} ${className ?? ""} ${open ? styles.shown : ""}`} onClick={(e) => { if ((e.target as Element).closest("a, button")) setOpen(false); }}>
        {children}
      </nav>
      <div aria-hidden="true" className={`${styles.shade} ${open ? styles.shown : ""}`} />
    </>
  );
}
