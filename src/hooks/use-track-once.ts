import { useEffect, useRef } from "react";
import { track } from "@/lib/track";

export function useTrackOnce(event: string, props?: Record<string, string>) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    track(event, props);
  }, [event, props]);
}
