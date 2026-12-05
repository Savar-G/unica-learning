"use client";

// Add another child (UNI-346): the first name, the grade, the country and the province, territory or state, and the
// interests. The server stores the country, the subdivision and the v1 province of that region (regionColumns, through
// cleanAddedChild in src/lib/account.ts). `region` is the family's region (familyRegion in src/lib/child-region.ts), or
// null when no child has one, and the parent chooses. The form starts with the current family region until the parent
// chooses one: a sibling's region saved since (a refresh) moves the start with it.
// A retry keeps the creation id (the route's retry key), so a create whose answer was lost never makes a second child.
// When the parent changed the form after a send and the route answers that the child already existed, the form does not
// say the changes were saved: it closes, shows the new child, and tells the parent to check the details.
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChildFields, Submit, errorText, post } from "@/components/account";
import { RegionFields, regionChoice, regionFieldToFix, type RegionChoice } from "@/components/child-region-fields";
import type { AccountError, ChildInput } from "@/lib/account";
import { cleanRegion, regionColumns, type Region } from "@/lib/assessment-v2-attempt/regions";
import { goalsPath } from "@/lib/child-goals";
import { track } from "@/lib/track";

const EMPTY: ChildInput = { firstName: "", grade: 4, province: "other" };

export function AddChild({ region: familyRegion }: { region: Region | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [child, setChild] = useState<ChildInput>(EMPTY);
  // The parent's choice, or null: the family's current region then shows.
  const [draft, setDraft] = useState<RegionChoice | null>(null);
  const region = draft ?? regionChoice(familyRegion);
  const [bad, setBad] = useState(false);
  const [badRegion, setBadRegion] = useState(false);
  const [failure, setFailure] = useState<AccountError | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);

  // The retry key and the first body sent with it; `edited` once a send with this key carried a different body.
  const sent = useRef<{ id: string; body: string; edited: boolean } | null>(null);
  const keptNote = kept && <p role="status" className="acct-alert">Your child was already added before your changes reached us, so your changes may not be saved. Check your child&apos;s name, grade and where they live on the <Link href="/account/settings">Account tab</Link>.</p>;
  if (!open) return <>{keptNote}<button className="btn ghost" type="button" onClick={() => { setKept(false); setOpen(true); }}>Add another child</button></>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const empty = !child.firstName.trim();
    const chosen = cleanRegion(region);
    setBad(empty);
    setBadRegion(!chosen);
    setFailure(null);
    if (empty || !chosen) {
      document.getElementById(empty ? "k-first" : regionFieldToFix("k", region) ?? "k-country")?.focus();
      return;
    }
    setBusy(true);
    const { province } = regionColumns(chosen);
    const fields = { ...child, province, region: chosen, firstName: child.firstName.trim() };
    const body = JSON.stringify(fields);
    if (!sent.current) sent.current = { id: crypto.randomUUID(), body, edited: false };
    else if (sent.current.body !== body) sent.current.edited = true;
    const res = await post("/api/account/children", { ...fields, creationId: sent.current.id });
    setBusy(false);
    if (!res.ok) {
      setFailure(res.error ?? "store_failed");
      return;
    }
    // An earlier send made the child, and this send's fields may not be the ones it stored.
    const unsure = res.existing === true && sent.current.edited;
    sent.current = null;
    track("child_added", unsure ? {} : { curriculum: province });
    setChild(EMPTY);
    setDraft(null);
    setOpen(false);
    if (unsure) {
      setKept(true);
      router.refresh();
    } else router.push(goalsPath("/account"));
  };

  return (
    <form className="acct-form acct-card" onSubmit={submit} noValidate>
      <h2>Add another child</h2>
      {failure && <p role="alert" className="acct-alert">{errorText(failure)}</p>}
      <ChildFields prefix="k" value={child} onChange={setChild} bad={bad}
        region={<RegionFields prefix="k" value={region} onChange={setDraft} bad={badRegion} hint="We match the test to what your child learns at school." />} />
      <div className="row2">
        <button className="btn ghost" type="button" disabled={busy} onClick={() => { setDraft(null); setOpen(false); }}>Cancel</button>
        <Submit busy={busy}>Add child</Submit>
      </div>
    </form>
  );
}
