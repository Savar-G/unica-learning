"use client";
import { useEffect, type RefObject } from "react";
import { track } from "@/lib/track";
import { CONSENT_CHANGE_EVENT, getConsent } from "@/lib/consent";
import { createReadingState, sectionQualifies } from "@/lib/report-reading";

// External (HTML <details>): programmatic open for beforeprint fires toggle events, so track <summary> clicks instead.
export function useReportReading(marker: RefObject<HTMLElement | null>, status: string, reportKey: string | null) {
  useEffect(() => {
    const card = marker.current?.closest<HTMLElement>(".report-v2-card");
    if (!card) return;
    const state = createReadingState({ track, now: () => performance.now(), status, reportKey, allowed: () => getConsent() === "granted" });

    const pending = new Set(card.querySelectorAll<HTMLElement>("[data-report-section]"));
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
