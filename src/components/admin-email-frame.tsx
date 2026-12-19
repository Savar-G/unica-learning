"use client";
import { useEffect, useRef, useState } from "react";

const PHONE = 390;

export function EmailFrame({ html, title }: { html: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(640);
  const [phone, setPhone] = useState(false);
  const measure = () => {
    const doc = ref.current?.contentDocument;
    if (doc?.readyState === "complete" && doc.body?.childElementCount) setHeight(Math.max(320, doc.body.scrollHeight + 8));
  };
  useEffect(measure, [html]);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><base target="_blank"><style>body{margin:0}</style></head><body>${html}</body></html>`;
  const show = (on: boolean) => {
    setPhone(on);
    requestAnimationFrame(() => requestAnimationFrame(measure));
  };
  return (
    <div className="mail-body">
      <div className="mail-widths" role="group" aria-label="Width">
        <button type="button" aria-pressed={!phone} onClick={() => show(false)}>Desktop</button>
        <button type="button" aria-pressed={phone} onClick={() => show(true)}>Phone</button>
      </div>
      <iframe
        ref={ref}
        title={title}
        className="mail-frame"
        // External (HTML iframe sandbox): allow-same-origin is safe only without allow-scripts (combining both allows sandbox escape).
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={doc}
        style={{ height, width: phone ? PHONE : "100%" }}
        onLoad={measure}
      />
    </div>
  );
}
