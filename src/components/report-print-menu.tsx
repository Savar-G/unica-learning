"use client";

import { useRef } from "react";
import { useReportPrintExpansion } from "@/lib/use-report-print-expansion";

type PrintMode = "summary" | "full";

export function ReportPrintMenu({ label, summary, full }: { label: string; summary: string; full: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const preparing = useRef(false);

  useReportPrintExpansion(menu);

  async function print(mode: PrintMode) {
    const control = menu.current;
    const report = control?.closest<HTMLElement>(".report-v2-card");
    if (!control || !report || preparing.current) return;
    preparing.current = true;
    control.open = false;
    control.querySelector("summary")?.focus();
    try {
      const images = [...report.querySelectorAll<HTMLImageElement>(".report-v2-print-pages img")];
      if (images.length) {
        let timer: number | undefined;
        try {
          await Promise.race([
            Promise.allSettled(images.map((image) => {
              image.loading = "eager";
              return image.decode();
            })),
            new Promise<void>((resolve) => { timer = window.setTimeout(resolve, 2000); }),
          ]);
        } finally {
          window.clearTimeout(timer);
        }
      }
      if (!report.isConnected) return;
      report.dataset.printMode = mode;
      window.print();
    } catch (error) {
      delete report.dataset.printMode;
      throw error;
    } finally {
      preparing.current = false;
    }
  }

  return <details ref={menu} className="report-v2-print-menu">
    <summary>{label}</summary>
    <div>
      <button type="button" onClick={() => { void print("summary"); }}>{summary}</button>
      <button type="button" onClick={() => { void print("full"); }}>{full}</button>
    </div>
  </details>;
}
