"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

export function RunRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  const [reading, startReading] = useTransition();
  const busy = useRef(reading);
  useEffect(() => {
    busy.current = reading;
  }, [reading]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || busy.current) return;
      busy.current = true;
      startReading(() => router.refresh());
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
