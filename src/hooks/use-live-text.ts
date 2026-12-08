// A live region that mounts already holding its text is never announced: screen readers speak changes to a region they
// already know. The desk's checked move (src/components/maya-exchange-controls.tsx) mounts with its paper instruction.
import { useEffect, useState } from "react";

/** The text for a live region: empty on the render that mounts it, then `text`, so the first words are a change. */
export function useLiveText(text: string): string {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return mounted ? text : "";
}
