"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import "./form-save.css";

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface FormSave<T> {
  value: T;
  busy: boolean;
  saved: boolean;
  edit: (value: T) => void;
  reset: () => void;
  run: (value: T, send: () => Promise<T | null>) => Promise<T | null>;
}

export function useFormSave<T>(stored: { snapshot: string; value: T }, same: (a: T, b: T) => boolean = sameJson, refresh?: () => void): FormSave<T> {
  const [seen, setSeen] = useState(stored.snapshot);
  const [base, setBase] = useState(() => stored.value);
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const [sending, setSending] = useState<{ value: T } | null>(null);
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);
  const [refreshing, startRefresh] = useTransition();
  const locked = () => inFlight.current || refreshing;

  if (stored.snapshot !== seen && !sending) {
    setSeen(stored.snapshot);
    if (!same(stored.value, base)) {
      setBase(() => stored.value);
      setSaved(false);
    }
  }

  return {
    value: sending ? sending.value : draft ? draft.value : base,
    busy: !!sending || refreshing,
    saved,
    edit: (next) => {
      if (locked()) return;
      setDraft({ value: next });
      setSaved(false);
    },
    reset: () => {
      if (locked()) return;
      setDraft(null);
      setSaved(false);
      setSeen(stored.snapshot);
      setBase(() => stored.value);
    },
    run: async (next, send) => {
      if (locked()) return null;
      inFlight.current = true;
      setSaved(false);
      setSending({ value: next });
      let result: T | null = null;
      try {
        result = await send();
      } finally {
        inFlight.current = false;
        setSending(null);
        if (result !== null) {
          const reply = result;
          setDraft(null);
          setBase(() => reply);
          setSaved(true);
          if (refresh) startRefresh(refresh);
        }
      }
      return result;
    },
  };
}

export function FormLock({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <fieldset className="form-lock" disabled={busy}>{children}</fieldset>;
}
