"use client";

// Add another child (UNI-346): the first name, the grade, the country and the province, territory or state, and the
// interests. The server stores the country, the subdivision and the v1 province of that region (regionColumns, through
// cleanAddedChild in src/lib/account.ts). `region` is the family's region (familyRegion in src/lib/child-region.ts), or
// null when no child has one, and the parent chooses.
// Form state follows useFormSave (form-save.tsx): the form starts with the family's current region until the parent edits
// the form (a sibling's region saved since, and a refresh, moves the start with it); the whole form is locked while the
// create is on its way, so the child stored is the child the form shows.
// A retry keeps the creation id (the route's retry key), so a create whose answer was lost never makes a second child.
// When the parent changed the form after a send and the route answers that the child already existed, the form does not
// say the changes were saved: it closes, shows the new child, and tells the parent how to check the details. `accountTab`:
// the Account tab is open to this family, so the note links to it; otherwise the note gives the support email.
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChildFields, Submit, errorText, post } from "@/components/account";
import { RegionFields, regionChoice, regionFieldToFix, regionHint, type RegionChoice } from "@/components/child-region-fields";
import { FormLock, useFormSave } from "@/components/form-save";
import type { AccountError, ChildInput } from "@/lib/account";
import { cleanRegion, regionColumns, type Region } from "@/lib/assessment-v2-attempt/regions";
import { goalsPath } from "@/lib/child-goals";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { ACCOUNT_PATH } from "@/lib/parent-shell";
import { track } from "@/lib/track";

const EMPTY: ChildInput = { firstName: "", grade: 4, province: "other" };

interface NewChild { child: ChildInput; region: RegionChoice }

function KeptNote({ accountTab }: { accountTab: boolean }) {
  const lead = "Your child was already added before your changes reached us, so your changes may not be saved.";
  return (
    <p role="status" className="acct-alert">
      {lead}{" "}
      {accountTab
        ? <>Check your child&apos;s name, grade and where they live on the <Link href={ACCOUNT_PATH}>Account tab</Link>.</>
        : <>To check or change your child&apos;s name, grade or where they live, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>}
    </p>
  );
}

export function AddChild({ region: familyRegion, snapshot, accountTab }: { region: Region | null; snapshot: string; accountTab: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useFormSave<NewChild>({ snapshot, value: { child: EMPTY, region: regionChoice(familyRegion) } });
  const { child, region } = form.value;
  const [bad, setBad] = useState(false);
  const [badRegion, setBadRegion] = useState(false);
  const [failure, setFailure] = useState<AccountError | null>(null);
  const [kept, setKept] = useState(false);

  // The retry key and the first body sent with it; `edited` once a send with this key carried a different body.
  const sent = useRef<{ id: string; body: string; edited: boolean } | null>(null);
  if (!open) return <>{kept && <KeptNote accountTab={accountTab} />}<button className="btn ghost" type="button" onClick={() => { setKept(false); setOpen(true); }}>Add another child</button></>;

  const close = () => {
    form.reset();
    setBad(false);
    setBadRegion(false);
    setFailure(null);
    setOpen(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.busy) return;
    const empty = !child.firstName.trim();
    const chosen = cleanRegion(region);
    setBad(empty);
    setBadRegion(!chosen);
    setFailure(null);
    if (empty || !chosen) {
      document.getElementById(empty ? "k-first" : regionFieldToFix("k", region) ?? "k-country")?.focus();
      return;
    }
    const { province } = regionColumns(chosen);
    const fields = { ...child, province, region: chosen, firstName: child.firstName.trim() };
    const body = JSON.stringify(fields);
    if (!sent.current) sent.current = { id: crypto.randomUUID(), body, edited: false };
    else if (sent.current.body !== body) sent.current.edited = true;
    const creationId = sent.current.id;
    let existing = false;
    const done = await form.run(form.value, async () => {
      const res = await post("/api/account/children", { ...fields, creationId });
      if (res?.ok !== true || res.error !== undefined || (res.existing !== undefined && res.existing !== true)) {
        setFailure(res?.ok === false ? res.error ?? "store_failed" : "store_failed");
        return null;
      }
      existing = res.existing === true;
      return form.value;
    });
    if (!done) return;
    // An earlier send made the child, and this send's fields may not be the ones it stored.
    const unsure = existing && sent.current.edited;
    sent.current = null;
    track("child_added", unsure ? {} : { curriculum: province });
    close();
    if (unsure) {
      setKept(true);
      router.refresh();
    } else router.push(goalsPath("/account"));
  };

  return (
    <form className="acct-form acct-card" onSubmit={submit} noValidate>
      <h2>Add another child</h2>
      {failure && <p role="alert" className="acct-alert">{errorText(failure)}</p>}
      <FormLock busy={form.busy}>
        <ChildFields prefix="k" value={child} onChange={(next) => form.edit({ child: next, region })} bad={bad}
          region={<RegionFields prefix="k" value={region} onChange={(next) => form.edit({ child, region: next })} bad={badRegion} hint={regionHint("your child")} />} />
        <div className="row2">
          <button className="btn ghost" type="button" onClick={() => { if (!form.busy) close(); }}>Cancel</button>
          <Submit busy={form.busy}>Add child</Submit>
        </div>
      </FormLock>
    </form>
  );
}
