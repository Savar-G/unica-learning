"use client";

// One pattern for a form that saves a value (UNI-346), used by Add child and the region form. The form shows the
// parent's edit, else its base: the newest page data or save reply. While a save is out the form is locked, shows what
// it sent, and holds page data until the reply. "Saved." is an event flag: a successful reply sets it; an edit, Cancel,
// Save, or page data that differs from the base clears it. Page data is each new `stored` object (callers useMemo it from
// the server's props), so a refresh that brings back the region from before the save still counts.
import { useRef, useState, type ReactNode } from "react";
import "./form-save.css";

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface FormSave<T> {
  /** What the form shows: the value being sent, else the parent's edit, else the base. */
  value: T;
  busy: boolean;
  /** Show "Saved.": a save succeeded and nothing has happened since. */
  saved: boolean;
  edit: (value: T) => void;
  /** Cancel: drops the parent's edit and shows the page's value. */
  reset: () => void;
  /** Sends `value`. `send` answers the value the server saved, or null when the save failed. Null while a save is out. */
  run: (value: T, send: () => Promise<T | null>) => Promise<T | null>;
}

export function useFormSave<T>(stored: T, same: (a: T, b: T) => boolean = sameJson): FormSave<T> {
  // The page data the form last took in, by identity: a new `stored` is new page data.
  const [seen, setSeen] = useState(() => stored);
  const [base, setBase] = useState(() => stored);
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const [sending, setSending] = useState<{ value: T } | null>(null);
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);

  // Page data that arrives while a save is out is held: this runs again after the reply.
  if (stored !== seen && !sending) {
    setSeen(() => stored);
    if (!same(stored, base)) {
      setBase(() => stored);
      setSaved(false);
    }
  }

  return {
    value: sending ? sending.value : draft ? draft.value : base,
    busy: !!sending,
    saved,
    edit: (next) => {
      if (inFlight.current) return;
      setDraft({ value: next });
      setSaved(false);
    },
    reset: () => {
      if (inFlight.current) return;
      setDraft(null);
      setSaved(false);
      setSeen(() => stored);
      setBase(() => stored);
    },
    run: async (next, send) => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setSaved(false);
      setSending({ value: next });
      let result: T | null = null;
      try {
        result = await send();
      } finally {
        inFlight.current = false;
        setSending(null);
        // A failed reply keeps the parent's edit; held page data becomes the base at the next render either way.
        if (result !== null) {
          const reply = result;
          setDraft(null);
          setBase(() => reply);
          setSaved(true);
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
