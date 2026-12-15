"use client";

import { useState } from "react";
import { useLessonPaper } from "@/components/lesson-paper";
import { useLiveText } from "@/hooks/use-live-text";
import { exchangeControlCopy, type ExchangeTarget } from "@/lib/maya/checked-exchange";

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
  const copy = exchangeControlCopy(target);
  const status = paper ? copy.paper : error ? "The board could not take that move. Try again." : "";
  // The control mounts with its paper instruction: the region starts empty so that instruction is announced.
  const announced = useLiveText(status);
  const exchange = async () => {
    setBusy(true);
    setError(false);
    try { setError(!await submit(target)); }
    catch { setError(true); }
    finally { setBusy(false); }
  };

  return (
    <div className="desk-exchange" role="group" aria-label={copy.label}>
      {!paper && <button type="button" className="desk-exchange-go" disabled={disabled || busy} onClick={() => void exchange()}>{copy.button}</button>}
      {!shared && <button type="button" disabled={busy} onClick={() => setPaper(!paper)}>{paper ? "Use board" : "Use paper"}</button>}
      <p className={status ? undefined : "sr-only"} role="status">{announced}</p>
    </div>
  );
}
