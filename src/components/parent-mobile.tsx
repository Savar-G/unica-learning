"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { DeskTop, Eyebrow, focusOnShow, PlacementFrame } from "@/components/placement-v2-desk";
import { BUSINESS_NAME, MAILING_ADDRESS, SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { normalizePhone } from "@/lib/phone-number";

export const MOBILE_SAVE_FAILED = "We could not save your mobile number. Try again.";

export function mobileError(value: string) {
  if (!value.trim()) return "Enter your mobile number.";
  return normalizePhone(value) ? null : "Enter a valid Canadian or US mobile number.";
}

export function PlacementMobileField({ child, value, error, onChange }: {
  child: string; value: string; error: string | null; onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="pv2-field pv2-mobile-field">
      <label className="pv2-label" htmlFor={id}>Mobile number</label>
      <input id={id} className="pv2-input" type="tel" autoComplete="tel" required maxLength={40}
        aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
        value={value} onChange={(event) => onChange(event.target.value)} />
      {error && <p id={`${id}-error`} className="pv2-error" role="alert">{error}</p>}
      {/* This control previews the proposed opt-in. */}
      <label className="pv2-mobile-consent">
        <input type="checkbox" aria-describedby={`${id}-sender`} />
        <span>Cedric, our founder, may text you about {child}&apos;s results. Reply STOP anytime.</span>
      </label>
      <p id={`${id}-sender`} className="pv2-mobile-sender">
        {BUSINESS_NAME} · {MAILING_ADDRESS}<br />
        <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>
      </p>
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
            event.currentTarget.querySelector('input[type="tel"]')?.focus();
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
          <h1 className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>Add your mobile number</h1>
          <PlacementMobileField child={child} value={value} error={error} onChange={(next) => { setValue(next); setError(null); }} />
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
      <h2 id={`${id}-label`}>Mobile number</h2>
      {editing ? (
        <form className="acct-form" noValidate onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const problem = mobileError(value);
          setError(problem);
          if (problem) {
            event.currentTarget.querySelector('input[type="tel"]')?.focus();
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
            <label className="sr-only" htmlFor={id}>Mobile number</label>
            <input id={id} type="tel" autoComplete="tel" required maxLength={40} value={value}
              aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
              onChange={(event) => { setValue(event.target.value); setError(null); }} />
          </div>
          {error && <p className="acct-alert" id={`${id}-error`} role="alert">{error}</p>}
          <button className="btn" disabled={saving}>{saving ? "Saving…" : "Save number"}</button>
          <button className="btn ghost" type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
        </form>
      ) : <>
        <p>{saved ?? "No mobile number saved."}</p>
        {notice && <p className="acct-alert acct-saved" role="status">Your mobile number is saved.</p>}
        <button className="btn ghost" type="button" onClick={() => {
          setEditing(true);
          setValue(saved ?? "");
          setError(null);
          setNotice(false);
        }}>{saved ? "Edit number" : "Add number"}</button>
      </>}
    </section>
  );
}
