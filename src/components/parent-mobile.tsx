"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { DeskTop, Eyebrow, focusOnShow, PlacementFrame } from "@/components/placement-v2-desk";
import { normalizePhone } from "@/lib/phone-number";

export const MOBILE_SAVE_FAILED = "We could not save your phone number. Try again.";

export function mobileError(value: string) {
  if (!value.trim()) return "Enter your phone number.";
  return normalizePhone(value) ? null : "Enter a valid Canadian or US phone number.";
}

/** The hint under the phone field: texts stay about workbooks (Cedric, 2026-12-12). */
export const phoneHint = (owner: string) => `For updates about ${owner} workbooks.`;

/** `owner` is the child's name as a possessive ("Asha's"), or "your child's" when the name is not known. */
export function PlacementMobileField({ owner, value, error, onChange, focus = false }: {
  owner: string; value: string; error: string | null; onChange: (value: string) => void; focus?: boolean;
}) {
  const id = useId();
  return (
    <div className="pv2-field">
      <label className="pv2-label" htmlFor={id}>Phone number</label>
      <input id={id} className="pv2-input" type="tel" autoComplete="tel" required maxLength={40} ref={focus ? focusOnShow : undefined}
        aria-invalid={!!error} aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
        value={value} onChange={(event) => onChange(event.target.value)} />
      {error && <p id={`${id}-error`} className="pv2-error" role="alert">{error}</p>}
      <p id={`${id}-hint`} className="pv2-account-note">{phoneHint(owner)}</p>
    </div>
  );
}

async function saveMobile(value: string, onlyIfMissing: boolean): Promise<string | null> {
  try {
    const res = await fetch("/api/account/mobile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mobile: value, onlyIfMissing }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || !("mobile" in body) || typeof body.mobile !== "string") return null;
    return normalizePhone(body.mobile) === body.mobile ? body.mobile : null;
  } catch {
    return null;
  }
}

export function ReturningParentMobile({ child }: { child: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <PlacementFrame>
      <DeskTop />
      <main className="pv2-desk-main pv2-ask-main">
        <form className="pv2-ask" noValidate onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const problem = mobileError(value);
          setError(problem);
          if (problem) {
            event.currentTarget.querySelector<HTMLInputElement>('input[type="tel"]')?.focus();
            return;
          }
          setSaving(true);
          if (await saveMobile(value, true)) router.refresh();
          else {
            setError(MOBILE_SAVE_FAILED);
            setSaving(false);
          }
        }}>
          <Eyebrow>For parents</Eyebrow>
          <h1 className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>Add your phone number</h1>
          <div className="pv2-mobile-field">
            <PlacementMobileField owner={`${child}'s`} value={value} error={error} onChange={(next) => { setValue(next); setError(null); }} />
          </div>
          <button className="pv2-btn" disabled={saving}>{saving ? "Saving…" : "Continue →"}</button>
        </form>
      </main>
    </PlacementFrame>
  );
}

export function ParentMobileSettings({ initial }: { initial: string | null }) {
  const id = useId();
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial ?? "");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);
  return (
    <section className="acct-card acct-mobile-settings" aria-labelledby={`${id}-label`}>
      <h2 id={`${id}-label`}>Phone number</h2>
      {editing ? (
        <form className="acct-form" noValidate onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const problem = mobileError(value);
          setError(problem);
          if (problem) {
            event.currentTarget.querySelector<HTMLInputElement>('input[type="tel"]')?.focus();
            return;
          }
          setSaving(true);
          const mobile = await saveMobile(value, false);
          setSaving(false);
          if (mobile) {
            setSaved(mobile);
            setEditing(false);
            setNotice(true);
          } else setError(MOBILE_SAVE_FAILED);
        }}>
          <div className={error ? "fld bad" : "fld"}>
            <label className="sr-only" htmlFor={id}>Phone number</label>
            <input id={id} type="tel" autoComplete="tel" required maxLength={40} value={value}
              aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
              onChange={(event) => { setValue(event.target.value); setError(null); }} />
          </div>
          {error && <p className="acct-alert" id={`${id}-error`} role="alert">{error}</p>}
          <button className="btn" disabled={saving}>{saving ? "Saving…" : "Save phone number"}</button>
          <button className="btn ghost" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
        </form>
      ) : <>
        <p>{saved ?? "No phone number saved."}</p>
        {notice && <p className="acct-alert acct-saved" role="status">Your phone number is saved.</p>}
        <button className="btn ghost" type="button" onClick={() => {
          setEditing(true);
          setValue(saved ?? "");
          setError(null);
          setNotice(false);
        }}>{saved ? "Edit phone number" : "Add phone number"}</button>
      </>}
    </section>
  );
}
