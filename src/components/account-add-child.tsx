"use client";

// Add another child (UNI-346): the first name, the grade, the country and the province, territory or state, and the
// interests. The server stores the country, the subdivision and the v1 province of that region (regionColumns, through
// cleanAddedChild in src/lib/account.ts). `region` is the family's region (familyRegion in src/lib/child-region.ts), or
// null when no child has one, and the parent chooses. The form starts with the current family region until the parent
// chooses one: a sibling's region saved since (a refresh) moves the start with it.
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

  const creationId = useRef<string | null>(null);
  if (!open) return <button className="btn ghost" type="button" onClick={() => setOpen(true)}>Add another child</button>;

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
    creationId.current ??= crypto.randomUUID();
    const { province } = regionColumns(chosen);
    const res = await post("/api/account/children", { ...child, province, region: chosen, creationId: creationId.current, firstName: child.firstName.trim() });
    setBusy(false);
    if (!res.ok) {
      setFailure(res.error ?? "store_failed");
      return;
    }
    creationId.current = null;
    track("child_added", { curriculum: province });
    setChild(EMPTY);
    setDraft(null);
    setOpen(false);
    router.push(goalsPath("/account"));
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
