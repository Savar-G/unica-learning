"use client";
import { useEffect, type RefObject } from "react";

/**
 * While the browser prints, folded sections of the report open so the paper copy shows them, then fold back.
 * Printing starts from `.report-v2-card`; its print mode is cleared again when printing ends or the menu unmounts.
 */
export function useReportPrintExpansion(menu: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const report = menu.current?.closest<HTMLElement>(".report-v2-card");
    if (!report) return;
    const folded: HTMLDetailsElement[] = [];
    function expand() {
      for (const details of report?.querySelectorAll<HTMLDetailsElement>("details[data-report-print-expand]:not([open])") ?? []) {
        folded.push(details);
        details.open = true;
      }
    }
    function restore() {
      for (const details of folded) details.open = false;
      folded.length = 0;
      if (report) delete report.dataset.printMode;
    }
    window.addEventListener("beforeprint", expand);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("beforeprint", expand);
      window.removeEventListener("afterprint", restore);
      restore();
    };
  }, [menu]);
}
