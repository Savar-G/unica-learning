"use client";

// Where one child lives (UNI-346): the country and the province, territory or state, saved by
// /api/account/children/<id>/region. On the Account tab for each child, and on a v2 report whose child's region is not
// known (a child added before Add child asked for it), where a saved region reloads the report.
// Form state follows useFormSave (form-save.tsx): the newest stored region shows until the parent edits it; the whole
// form is locked while a save, and the page refresh after it, is on its way; after a save the form shows the region the route answers it saved; Save
// always sends; "Saved." shows from a successful save until the next edit, Save or page data that differs.
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { RegionFields, regionChoice, regionFieldToFix, type RegionChoice } from "@/components/child-region-fields";
import { FormLock, useFormSave } from "@/components/form-save";
import { cleanRegion, type Region } from "@/lib/assessment-v2-attempt/regions";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { DESK_HOME } from "@/lib/desk";
import "./account-child-region.css";

const email = <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>;

type SaveError = "not_found" | "store_failed";

function failure(error: SaveError): ReactNode {
  if (error === "not_found") return <>We could not find this child on your account. Reload the page, or email {email}.</>;
  return <>We could not save where your child lives. Try again in a moment, or email {email}.</>;
}

const sameRegion = (a: RegionChoice, b: RegionChoice) => a.country === b.country && a.subdivision === b.subdivision;

export function ChildRegionForm({ childId, region, snapshot, hint }: { childId: string; region: Region | null; snapshot: string; hint?: ReactNode }) {
  const router = useRouter();
  // The refresh after a save keeps the form locked until it is shown: on a v2 report it removes this form.
  const form = useFormSave({ snapshot, value: regionChoice(region) }, sameRegion, () => router.refresh());
  const { value } = form;
  const [bad, setBad] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const prefix = `child-region-${childId}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.busy) return;
    const chosen = cleanRegion(value);
    setBad(!chosen);
    setError(null);
    if (!chosen) return void document.getElementById(regionFieldToFix(prefix, value) ?? `${prefix}-country`)?.focus();
    await form.run(chosen, async () => {
      let status = 0;
      let result: unknown;
      try {
        const res = await fetch(`/api/account/children/${encodeURIComponent(childId)}/region`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chosen) });
        status = res.status;
        result = await res.json();
      } catch {}
      // 423: the child's desk is open on this device (#301); an old page goes to the desk.
      if (status === 423) window.location.replace(DESK_HOME);
      else if (status === 401) router.push(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
      else {
        const reply = result && typeof result === "object" && "ok" in result ? result : null;
        if (status === 200 && reply?.ok === true && "region" in reply) {
          const region = cleanRegion(reply.region);
          if (region) return region;
        }
        setError(reply?.ok === false && "error" in reply && reply.error === "not_found" ? "not_found" : "store_failed");
      }
      return null;
    });
  };

  return (
    <form className="acd-region" onSubmit={(e) => void submit(e)} noValidate>
      <FormLock busy={form.busy}>
        <RegionFields prefix={prefix} value={value} onChange={(next) => { setError(null); form.edit(next); }} bad={bad} hint={hint} />
        <button className="btn ghost" type="submit" aria-busy={form.busy}>{form.busy ? <span className="spin" aria-label="Saving" /> : "Save"}</button>
      </FormLock>
      {error && <p role="alert" className="acct-alert">{failure(error)}</p>}
      <p className="small acd-saved" role="status">{form.saved && !form.busy ? "Saved." : ""}</p>
    </form>
  );
}
