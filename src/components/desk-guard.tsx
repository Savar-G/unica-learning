"use client";

import { useEffect } from "react";
import { createDeskGuard, DESK_CHANNEL, DESK_HIDDEN as HIDDEN, DESK_OPENED } from "@/lib/desk-guard";
import { DESK_HOME } from "@/lib/desk";


let guard: ReturnType<typeof createDeskGuard> | null = null;
function theGuard() {
  guard ??= createDeskGuard({
    deskOpen: async () => {
      const res = await fetch("/api/desk/state", { cache: "no-store" });
      if (!res.ok) throw new Error(`desk state ${res.status}`);
      return ((await res.json()) as { open?: unknown }).open === true;
    },
    hide: () => document.documentElement.setAttribute(HIDDEN, ""),
    show: () => document.documentElement.removeAttribute(HIDDEN),
    toDesk: () => window.location.replace(DESK_HOME),
  });
  return guard;
}

export const mayActAsParent = () => theGuard().mayAct();

export function DeskGuard() {
  useEffect(() => {
    const g = theGuard();
    // External (Browsers / bfcache): bfcache restores pages without hitting middleware, so re-verify on pageshow when persisted.
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === "back_forward" || document.documentElement.hasAttribute(HIDDEN)) void g.pageShown(true);
    const onShow = (e: PageTransitionEvent) => void g.pageShown(e.persisted);
    const onVisible = () => { if (document.visibilityState === "visible") void g.visible(); };
    const onStorage = (e: StorageEvent) => { if (e.key === DESK_CHANNEL) g.message(DESK_OPENED); };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(DESK_CHANNEL) : null;
    if (channel) channel.onmessage = (e) => g.message(e.data);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      channel?.close();
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}

export function AnnounceDesk() {
  useEffect(() => {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(DESK_CHANNEL);
      channel.postMessage(DESK_OPENED);
      channel.close();
    }
    // External (Browsers): fall back to storage events for cross-tab signaling when BroadcastChannel is unavailable.
    try { localStorage.setItem(DESK_CHANNEL, String(Date.now())); } catch {}
  }, []);
  return null;
}
