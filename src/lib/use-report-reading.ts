"use client";
import { useEffect, type RefObject } from "react";
import { track } from "@/lib/track";
import { createReadingState } from "@/lib/report-reading";

/**
 * Feeds the reading events of one report page view from the browser. `marker` is any element inside `.report-v2-card`.
 * Sections carry `data-report-section`; openers carry `data-report-open` (a <details> counts when its summary is
 * clicked, so opening every section for print does not); a retake link carries `data-report-retake`.
 */
export function useReportReading(marker: RefObject<HTMLElement | null>, status: string, reportKey: string | null) {
  useEffect(() => {
    const card = marker.current?.closest<HTMLElement>(".report-v2-card");
    if (!card) return;
    const state = createReadingState({ track, now: () => performance.now(), status, reportKey });

    const sections = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.intersectionRatio >= 0.1 || entry.intersectionRect.height >= window.innerHeight * 0.4) {
          state.sectionSeen((entry.target as HTMLElement).dataset.reportSection ?? "");
        }
      }
    }, { threshold: [0, 0.1, 0.25, 0.5] });
    for (const section of card.querySelectorAll<HTMLElement>("[data-report-section]")) sections.observe(section);

    let frame = 0;
    function measure() {
      frame = 0;
      const box = card!.getBoundingClientRect();
      if (box.height <= 0) return;
      const seen = window.innerHeight - box.top;
      state.scrolled(Math.max(0, Math.min(100, (seen / box.height) * 100)));
    }
    function onScroll() {
      if (!frame) frame = window.requestAnimationFrame(measure);
    }
    function onClick(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("[data-report-retake]")) state.retakeClicked();
      const opener = target.closest<HTMLElement>("[data-report-open]");
      if (!opener || !card!.contains(opener)) return;
      if (opener instanceof HTMLDetailsElement) {
        if (target.closest("summary")?.parentElement === opener && !opener.open) state.opened(opener.dataset.reportOpen ?? "");
      } else state.opened(opener.dataset.reportOpen ?? "");
    }
    const onVisibility = () => (document.visibilityState === "hidden" ? state.hide() : state.show());
    const onPrint = () => state.printed();

    if (document.visibilityState === "visible") state.show();
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("beforeprint", onPrint);
    window.addEventListener("pagehide", state.hide);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("beforeprint", onPrint);
      window.removeEventListener("pagehide", state.hide);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("click", onClick);
      if (frame) window.cancelAnimationFrame(frame);
      sections.disconnect();
      state.hide();
    };
  }, [marker, status, reportKey]);
}
