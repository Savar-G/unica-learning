"use client";

// Workbooks > Bank check (UNI-270): the form that picks two versions to compare. A plain GET form, so a submit loads the
// page again. A refresh (after a freeze, say) keeps the versions that the founder picked; only a form that the founder did
// not touch follows the versions of the page. The result names its own pair, so a kept pick never hides what it compares.
// A version that the address does not name as a frozen version shows as "Choose a version", never as another version.
import { useState } from "react";
import type { SnapshotMeta } from "@/lib/workbook-v2-bank/types";

type Pair = { from: string; to: string };

export function AdminBankCompareForm({ levelId, newest, from, to }: { levelId: string; newest: readonly SnapshotMeta[]; from: number | null; to: number | null }) {
  const [chosen, setChosen] = useState<Pair | null>(null);
  const shown = (v: number | null) => (newest.some((s) => s.version === v) ? String(v) : "");
  const pair = chosen ?? { from: shown(from), to: shown(to) };
  const select = (name: keyof Pair) => <select name={name} required value={pair[name]} onChange={(e) => setChosen({ ...pair, [name]: e.target.value })}>
    <option value="">Choose a version</option>
    {newest.map((s) => <option key={s.id} value={s.version}>Version {s.version}</option>)}
  </select>;
  return <form className="adm-filters" method="get" aria-label="Compare two versions">
    <input type="hidden" name="level" value={levelId} />
    <label>From{select("from")}</label>
    <label>To{select("to")}</label>
    <button type="submit" className="btn ghost adm-btn">Compare</button>
  </form>;
}
