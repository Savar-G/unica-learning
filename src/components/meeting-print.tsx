"use client";

import { useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";

export function MeetingPrint({ children, button }: { children: ReactNode; button?: string }) {
  const [printing, setPrinting] = useState(false);

  function print() {
    flushSync(() => setPrinting(true));
    window.addEventListener("afterprint", () => setPrinting(false), { once: true });
    window.print();
  }

  const sheet = printing && createPortal(<div className="meeting-print" data-look="warm">{children}</div>, document.body);
  if (button) return <><button className={button} type="button" onClick={print}>Print teacher summary</button>{sheet}</>;

  return (
    <details className="meeting-preview">
      <summary>Teacher meeting summary</summary>
      <button className="btn" type="button" onClick={print}>Print teacher summary</button>
      {children}
      {sheet}
    </details>
  );
}
