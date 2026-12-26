"use client";

import { useTrackOnce } from "@/hooks/use-track-once";

export function TrackOnce({ event, props }: { event: string; props?: Record<string, string> }) {
  useTrackOnce(event, props);
  return null;
}
