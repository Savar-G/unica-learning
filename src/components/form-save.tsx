"use client";

// One pattern for a form that saves a value (UNI-346): Add child and the region form use it, so form state cannot go
// wrong during or after a save in one of them only.
// - The form shows the page's value (`stored`, from the server) until the parent edits it. A change of the page's value
//   (a refresh, another tab) replaces it while the parent has no unsaved edit.
// - While a save is on its way, the form is locked: FormLock disables every field and button, `edit`, `reset` and `run`
//   do nothing, and the form shows the value being sent.
// - After a save, the form shows the value the server says it saved, not the page's value from before the save (also
//   one that came while the save was on its way). The page's next change replaces it: the refresh after the save brings
//   the server's value, or a newer one from another tab.
// - `run` always sends: it never skips a save by comparing the value with the page's data.
// - `saved` is the server's saved value; the form says "Saved." only while the value it shows equals it (`showsSaved`).
import { useRef, useState, type ReactNode } from "react";
import "./form-save.css";

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface FormSave<T> {
  /** What the form shows: the value being sent, else the parent's edit, else the base (the page's or the saved value). */
  value: T;
  busy: boolean;
  /** The value the last save stored, or null. */
  saved: T | null;
  showsSaved: boolean;
  edit: (value: T) => void;
  /** Drops the parent's edit and shows the page's value. */
  reset: () => void;
  /** Sends `value`. `send` answers the value the server saved, or null when the save failed. Null while a save is on its way. */
  run: (value: T, send: () => Promise<T | null>) => Promise<T | null>;
}

export function useFormSave<T>(stored: T, same: (a: T, b: T) => boolean = sameJson): FormSave<T> {
  const [base, setBase] = useState(stored);
  // The page's value the form last took in; a different one is a change of the page's value. Null: take in the page's
  // value at the next render (after a reset or a failed save).
  const [seen, setSeen] = useState<{ value: T } | null>({ value: stored });
  const [draft, setDraft] = useState<T | null>(null);
  const [sending, setSending] = useState<T | null>(null);
  const [saved, setSaved] = useState<T | null>(null);
  const inFlight = useRef(false);

  if (!seen || !same(stored, seen.value)) {
    setSeen({ value: stored });
    // A page's value that comes while a save is on its way was read before the save's answer: the answer wins.
    if (sending === null) setBase(stored);
  }
  const value = sending ?? draft ?? base;

  return {
    value,
    busy: sending !== null,
    saved,
    showsSaved: sending === null && saved !== null && same(value, saved),
    edit: (next) => { if (!inFlight.current) setDraft(next); },
    reset: () => {
      if (inFlight.current) return;
      setDraft(null);
      setSeen(null);
    },
    run: async (next, send) => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setSaved(null);
      setSending(next);
      let result: T | null = null;
      try {
        result = await send();
      } finally {
        inFlight.current = false;
        setSending(null);
        // A failed save leaves the parent's edit as it was (no edit could change it meanwhile), and takes in the page's
        // value, which may have changed while the save was on its way.
        if (result === null) setSeen(null);
        else {
          setDraft(null);
          setBase(result);
          setSaved(result);
        }
      }
      return result;
    },
  };
}

/** Every field and button of a form, disabled while its save is on its way. */
export function FormLock({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <fieldset className="form-lock" disabled={busy}>{children}</fieldset>;
}
