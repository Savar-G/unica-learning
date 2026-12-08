"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { stepEntryLabel, stepEntryLength, type StepEntryResult, type StepEntryTarget } from "@/lib/maya/step-entry";

export interface StepEntryControl {
  target: StepEntryTarget;
  disabled?: boolean;
  /** Null when the entry did not reach Maya. */
  submit(target: StepEntryTarget, value: string): Promise<StepEntryResult | null>;
}

/** Each verdict in words. None holds the cell's value (D-326). */
const RESULT_LINES: Record<StepEntryResult, string> = {
  correct: "That is right.",
  different: "Not that one. Check the step and try again.",
  unreadable: "Use digits only.",
  stale: "Maya has moved on. Listen for her next step.",
};

/**
 * One answer step cell for the child's entry: a native text field sized to the cell, with the numeric keypad on touch.
 * Enter sends the entry, Escape clears it. Only the verdict comes back.
 */
export function StepEntry({ target, disabled, submit }: StepEntryControl) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const length = stepEntryLength(target.cell);
  const label = stepEntryLabel(target.cell);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || disabled || !value.trim()) return;
    setBusy(true);
    setLine(null);
    try {
      const result = await submit(target, value);
      setLine(result ? RESULT_LINES[result] : "Maya could not take that entry. Try again.");
      if (result === "correct") setValue("");
    } catch { setLine("Maya could not take that entry. Try again."); }
    finally { setBusy(false); }
  };
  const cancel = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    setValue("");
    setLine(null);
  };

  return (
    <form className="desk-exchange desk-entry" role="group" aria-label={label} onSubmit={(event) => void send(event)}>
      <label>
        <span className="sr-only">{label}</span>
        <input
          className="desk-entry-cell" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint="send"
          maxLength={length} size={length} style={{ width: `${length + 1.5}ch` }} value={value} disabled={disabled || busy}
          onChange={(event) => setValue(event.target.value.replace(/[^0-9]/g, "").slice(0, length))} onKeyDown={cancel}
        />
      </label>
      <button type="submit" className="desk-exchange-go" disabled={disabled || busy || !value}>Check</button>
      {line && <p role="status">{line}</p>}
    </form>
  );
}
