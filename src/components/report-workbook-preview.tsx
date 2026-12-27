"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { FactLine } from "@/components/fact-line";

export interface WorkbookPreviewView {
  label: string;
  close: string;
  previous: string;
  next: string;
  pages: readonly { href: string; title: string; caption: string }[];
}

export function ReportWorkbookPreview({ view }: { view: WorkbookPreviewView }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const page = view.pages[index];
  if (!page) return null;
  return <>
    <button type="button" className="report-preview-link" onClick={() => { setIndex(0); setOpen(true); dialog.current?.showModal(); }}>{view.label}</button>
    <dialog className="report-preview-dialog" ref={dialog} aria-labelledby="report-preview-heading" onClose={() => setOpen(false)}>
      <header>
        <h3 id="report-preview-heading">{view.label}</h3>
        <button type="button" onClick={() => dialog.current?.close()}>{view.close}</button>
      </header>
      <figure>
        {open && <Image src={page.href} alt={page.title} width={900} height={1165} unoptimized />}
        <figcaption aria-live="polite"><FactLine items={[page.caption, page.title]} /></figcaption>
      </figure>
      <nav aria-label={view.label}>
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>{view.previous}</button>
        <button type="button" disabled={index === view.pages.length - 1} onClick={() => setIndex(index + 1)}>{view.next}</button>
      </nav>
    </dialog>
  </>;
}
