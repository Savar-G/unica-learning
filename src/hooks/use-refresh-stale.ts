"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const shown = new Set<number>();

export function useRefreshStale(stamp: number, watch: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (shown.has(stamp)) router.refresh();
    shown.add(stamp);
  }, [stamp, router]);
  useEffect(() => {
    if (!watch) return;
    const visible = () => { if (document.visibilityState === "visible") router.refresh(); };
    const restored = (e: PageTransitionEvent) => { if (e.persisted) router.refresh(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", restored);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", restored);
    };
  }, [watch, router]);
}
