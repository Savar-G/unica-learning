"use client";

import { useEffect, useState, type RefObject } from "react";

type Playback = "playing" | "paused" | "reduced";

export function useDemoPlayback(ref: RefObject<Element | null>) {
  const [playback, setPlayback] = useState<Playback>("playing");
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let near = true;
    const update = () => setPlayback(motion.matches ? "reduced" : near ? "playing" : "paused");
    const observer = typeof IntersectionObserver === "function"
      ? new IntersectionObserver(entries => {
          near = entries[entries.length - 1].isIntersecting;
          update();
        }, { rootMargin: "300px 0px" })
      : null;
    observer?.observe(element);
    motion.addEventListener?.("change", update);
    update();
    return () => {
      observer?.disconnect();
      motion.removeEventListener?.("change", update);
    };
  }, [ref]);
  return playback;
}
