"use client";

import { useState } from "react";
import { useLessonPaper } from "@/components/lesson-paper";
import { SHARE_OBJECT, type ExchangeTarget } from "@/lib/maya/checked-exchange";

export interface ExchangeControl {
  target: ExchangeTarget;
  disabled?: boolean;
  submit(target: ExchangeTarget): Promise<boolean>;
}

/** A native button gives the same move to touch, keyboard and assistive technology. */
export function ExchangeControls({ target, disabled, submit }: ExchangeControl) {
  const { paper, setPaper, shared } = useLessonPaper();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const isShare = target.objectId === SHARE_OBJECT;
  const exchange = async () => {
    setBusy(true);
    setError(false);
    try { setError(!await submit(target)); }
    catch { setError(true); }
    finally { setBusy(false); }
  };

  return (
    // While the move is on its way the group is busy and the button says so; it stays disabled until the board answers.
    <div className="desk-exchange" role="group" aria-label={isShare ? "Share the tens" : "Trade a ten"} aria-busy={busy}>
      {!paper && <button type="button" className="desk-exchange-go" disabled={disabled || busy} onClick={() => void exchange()}>
        {busy ? (isShare ? "Sharing…" : "Trading…") : isShare ? "Share the tens" : "Exchange one ten"}
      </button>}
      {!shared && <button type="button" disabled={busy} onClick={() => setPaper(!paper)}>{paper ? "Use board" : "Use paper"}</button>}
      {paper && <p role="status">{isShare ? "Show the equal groups on your paper. Then tell Maya what each group has." : "Show the trade on your paper. Then tell Maya what changed."}</p>}
      {!paper && error && <p role="status">The board could not take that move. Try again.</p>}
    </div>
  );
}
