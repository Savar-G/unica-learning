"use client";

import { useEffect, useRef } from "react";

export function DemoVideo({ src, poster, label, className = "" }: { src: string; poster: string; label: string; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = video.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void el.play().catch(() => {});
      else el.pause();
    }, { threshold: 0.35 });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // External (HTML / @types/react): loading="lazy" on <video> defers poster fetches in supporting browsers but is not yet in VideoHTMLAttributes.
  const media = { src, poster, loading: "lazy" };
  return (
    <video ref={video} className={`gd-video ${className}`.trim()} {...media} muted loop playsInline controls preload="none" aria-label={label} />
  );
}
