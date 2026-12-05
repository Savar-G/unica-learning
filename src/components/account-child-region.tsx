"use client";

// Where one child lives (UNI-346): the country and the province, territory or state, saved by
// /api/account/children/<id>/region. On the Account tab for each child, and on a v2 report whose child has no region yet
// (a child added before Add child asked for it), where a saved region reloads the report with its next step.
// The selects show the stored region until the parent edits them, so a refresh that brings a newer region shows it. While
// a save is on its way they are locked, and "Saved." shows only for the region the page now shows.
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { RegionFields, regionChoice, regionFieldToFix, type RegionChoice } from "@/components/child-region-fields";
import { cleanRegion, type Region } from "@/lib/assessment-v2-attempt/regions";
import type { ChildRegionError, ChildRegionResult } from "@/lib/child-region";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { DESK_HOME } from "@/lib/desk";
import "./account-child-region.css";

const email = <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>;

function failure(error: ChildRegionError): ReactNode {
  if (error === "not_found") return <>We could not find this child on your account. Reload the page, or email {email}.</>;
  return <>We could not save where your child lives. Try again in a moment, or email {email}.</>;
}

export function ChildRegionForm({ childId, region, hint }: { childId: string; region: Region | null; hint?: ReactNode }) {
  const router = useRouter();
  // The parent's edit, or null: the stored region then shows, the current one after each refresh.
  const [draft, setDraft] = useState<RegionChoice | null>(null);
  const value = draft ?? regionChoice(region);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ChildRegionError | null>(null);
  // The region the last save stored, or null.
  const [saved, setSaved] = useState<Region | null>(null);
  const showsSaved = saved !== null && saved.country === value.country && saved.subdivision === value.subdivision;
  const sending = useRef(false);
  const prefix = `child-region-${childId}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current) return;
    setSaved(null);
    const chosen = cleanRegion(value);
    setBad(!chosen);
    setError(null);
    if (!chosen) return void document.getElementById(regionFieldToFix(prefix, value) ?? `${prefix}-country`)?.focus();
    if (region && chosen.country === region.country && chosen.subdivision === region.subdivision) return;
    sending.current = true;
    setBusy(true);
    let status = 0;
    let result: ChildRegionResult | null = null;
    try {
      const res = await fetch(`/api/account/children/${encodeURIComponent(childId)}/region`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chosen) });
      status = res.status;
      result = (await res.json()) as ChildRegionResult;
    } catch {}
    sending.current = false;
    setBusy(false);
    // 423: the child's desk is open on this device (#301); an old page goes to the desk.
    if (status === 423) return window.location.replace(DESK_HOME);
    if (status === 401) return router.push(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    if (!result?.ok) return setError(result?.error ?? "store_failed");
    setSaved(chosen);
    router.refresh();
  };

  return (
    <form className="acd-region" onSubmit={(e) => void submit(e)} noValidate>
      <RegionFields prefix={prefix} value={value} onChange={setDraft} bad={bad} hint={hint} disabled={busy} />
      <button className="btn ghost" type="submit" disabled={busy} aria-busy={busy}>{busy ? <span className="spin" aria-label="Saving" /> : "Save"}</button>
      {error && <p role="alert" className="acct-alert">{failure(error)}</p>}
      <p className="small acd-saved" role="status">{showsSaved ? "Saved." : ""}</p>
    </form>
  );
}
