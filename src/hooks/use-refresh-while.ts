"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

export function useRefreshWhile(waiting: boolean, everyMs: number, limit: number): void {
  const router = useRouter();
  const count = useRef(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (++count.current > limit) { clearInterval(timer); return; }
      router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [waiting, everyMs, limit, router]);
}
