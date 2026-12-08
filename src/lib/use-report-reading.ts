"use client";
import { useEffect, type RefObject } from "react";
import { track } from "@/lib/track";
import { CONSENT_CHANGE_EVENT, getConsent } from "@/lib/consent";
import { createReadingState, sectionQualifies } from "@/lib/report-reading";

/**
 * Feeds the reading events of one report page view from the browser. `marker` is any element inside `.report-v2-card`.
 * Sections carry `data-report-section`; openers carry `data-report-open` (a <details> counts when its summary is
 * clicked, so opening every section for print does not); a retake link carries `data-report-retake`.
 */
export function useReportReading(marker: RefObject<HTMLElement | null>, status: string, reportKey: string | null) {
  useEffect(() => {
    const card = marker.current?.closest<HTMLElement>(".report-v2-card");
    if (!card) return;
    const state = createReadingState({ track, now: () => performance.now(), status, reportKey, allowed: () => getConsent() === "granted" });

    // The observer reports a section as it crosses a ratio, which a section taller than ten screens never does past
    // the first sliver. Every scroll measurement therefore also checks the sections not yet seen.
    const pending = new Set(card.querySelectorAll<HTMLElement>("[data-report-section]"));
    // A hidden tab keeps its layout, so nothing counts as seen or scrolled until the tab shows again.
    const hidden = () => document.visibilityState === "hidden";
    function sectionsInView() {
      if (hidden()) return;
      for (const section of pending) {
        if (!sectionQualifies(section.getBoundingClientRect(), window.innerHeight)) continue;
        pending.delete(section);
        state.sectionSeen(section.dataset.reportSection ?? "");
      }
    }
    const sections = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) sectionsInView();
    }, { threshold: [0, 0.1, 0.25, 0.5] });
    for (const section of pending) sections.observe(section);

    let frame = 0;
    function measure() {
      frame = 0;
      if (hidden()) return;
      sectionsInView();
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
    const onVisibility = () => {
      if (hidden()) state.hide();
      else {
        state.show();
        measure();
      }
    };
    const onConsent = () => state.consentChanged();
    const onPrint = () => state.printed();

    if (document.visibilityState === "visible") state.show();
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("beforeprint", onPrint);
    window.addEventListener("pagehide", state.hide);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("click", onClick);
    window.addEventListener(CONSENT_CHANGE_EVENT, onConsent);
    window.addEventListener("storage", onConsent);
    return () => {
      window.removeEventListener(CONSENT_CHANGE_EVENT, onConsent);
      window.removeEventListener("storage", onConsent);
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
