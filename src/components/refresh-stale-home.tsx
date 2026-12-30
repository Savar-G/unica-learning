"use client";

import { useRefreshStale } from "@/hooks/use-refresh-stale";

export function RefreshStaleHome({ stamp, watch }: { stamp: number; watch: boolean }) {
  useRefreshStale(stamp, watch);
  return null;
}
