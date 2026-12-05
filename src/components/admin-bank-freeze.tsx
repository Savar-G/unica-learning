"use client";

// Workbooks > Bank check (UNI-270): the freeze button. The page shows it only when every item is approved at its current
// revision. It runs freezeLevel on the server (the command line's freezeBank and the bank_freeze_level database function),
// which checks everything again and saves the version, or nothing.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SheetCapacity } from "@/lib/workbook-v2/build/freeze-bank";
import { CapacityTable } from "@/components/admin-bank-check";

interface FreezeAnswer { ok?: boolean; error?: string; problems?: string[]; version?: number; capacity?: SheetCapacity[]; warnings?: string[] }

export function AdminBankFreeze({ levelId, levelName, nextVersion }: { levelId: string; levelName: string; nextVersion: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<FreezeAnswer | null>(null);
  const freeze = async () => {
    if (!window.confirm(`Freeze ${levelName} as version ${nextVersion}? A frozen version can never be changed or deleted.`)) return;
    setBusy(true);
    setAnswer(null);
    try {
      const res = await fetch("/api/admin/bank-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "freeze", levelId }) });
      const got = await res.json().catch(() => null) as FreezeAnswer | null;
      setAnswer(got ?? { ok: false, error: `The freeze did not work (${res.status}).` });
      if (got?.ok) router.refresh();
    } catch { setAnswer({ ok: false, error: "The answer was lost. Reload the page to see if the version was saved." }); }
    finally { setBusy(false); }
  };
  return <div>
    <div className="adm-row">
      <button type="button" className="btn adm-btn" disabled={busy} onClick={freeze}>{busy ? "Freezing" : `Freeze ${levelName} as version ${nextVersion}`}</button>
    </div>
    {busy && <p role="status">The freeze checks and draws every sheet again. It can take a few minutes. Keep this page open.</p>}
    {answer?.ok && <p role="status">Saved {levelName} version {answer.version}.</p>}
    {answer && !answer.ok && <div role="alert" className="adm-note">
      {answer.error ?? "The freeze found problems. Nothing was saved."}
      {answer.problems && <ul>{answer.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>}
    {answer?.capacity && <CapacityTable capacity={answer.capacity} />}
  </div>;
}
