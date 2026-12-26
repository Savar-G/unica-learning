"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Submit, errorText, post } from "@/components/account";
import { ChildFields } from "@/components/account-child-fields";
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
