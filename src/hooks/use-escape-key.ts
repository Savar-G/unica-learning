// A key listener for a mode the child leaves with Escape (the board's pointing mode, src/components/maya-board-selection.tsx).
import { useEffect } from "react";

/** While `on`, Escape calls `leave`. */
export function useEscapeKey(on: boolean, leave: () => void) {
  useEffect(() => {
    if (!on) return;
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") leave(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [on, leave]);
}
