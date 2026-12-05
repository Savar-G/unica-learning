"use client";

// Where one child lives (UNI-346): the country and the province, territory or state, saved by
// /api/account/children/<id>/region. On the Account tab for each child, and on a v2 report whose child's region is not
// known (a child added before Add child asked for it), where a saved region reloads the report.
// Form state follows useFormSave (form-save.tsx): the newest stored region shows until the parent edits it; the whole
// form is locked while a save is on its way; after a save the form shows the region the route answers it saved; Save
// always sends; "Saved." shows from a successful save until the next edit, Save or page data that differs.
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { RegionFields, regionChoice, regionFieldToFix, type RegionChoice } from "@/components/child-region-fields";
import { FormLock, useFormSave } from "@/components/form-save";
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

const sameRegion = (a: RegionChoice, b: RegionChoice) => a.country === b.country && a.subdivision === b.subdivision;

export function ChildRegionForm({ childId, region, hint }: { childId: string; region: Region | null; hint?: ReactNode }) {
  const router = useRouter();
  // One object per page load: a refresh is new page data even when it brings the same region.
  const stored = useMemo(() => regionChoice(region), [region]);
  const form = useFormSave<RegionChoice>(stored, sameRegion);
  const { value } = form;
  const [bad, setBad] = useState(false);
  const [error, setError] = useState<ChildRegionError | null>(null);
  const prefix = `child-region-${childId}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.busy) return;
    const chosen = cleanRegion(value);
    setBad(!chosen);
    setError(null);
    if (!chosen) return void document.getElementById(regionFieldToFix(prefix, value) ?? `${prefix}-country`)?.focus();
    const saved = await form.run(chosen, async () => {
      let status = 0;
      let result: ChildRegionResult | null = null;
      try {
        const res = await fetch(`/api/account/children/${encodeURIComponent(childId)}/region`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chosen) });
        status = res.status;
        result = (await res.json()) as ChildRegionResult;
      } catch {}
      // 423: the child's desk is open on this device (#301); an old page goes to the desk.
      if (status === 423) window.location.replace(DESK_HOME);
      else if (status === 401) router.push(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
      else if (!result?.ok) setError(result?.error ?? "store_failed");
      return status === 200 && result?.ok ? cleanRegion(result.region) ?? chosen : null;
    });
    if (saved) router.refresh();
  };

  return (
    <form className="acd-region" onSubmit={(e) => void submit(e)} noValidate>
      <FormLock busy={form.busy}>
        <RegionFields prefix={prefix} value={value} onChange={form.edit} bad={bad} hint={hint} />
        <button className="btn ghost" type="submit" aria-busy={form.busy}>{form.busy ? <span className="spin" aria-label="Saving" /> : "Save"}</button>
      </FormLock>
      {error && <p role="alert" className="acct-alert">{failure(error)}</p>}
      <p className="small acd-saved" role="status">{form.saved ? "Saved." : ""}</p>
    </form>
  );
}
