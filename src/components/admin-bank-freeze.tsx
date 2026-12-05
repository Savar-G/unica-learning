"use client";

// Workbooks > Bank check (UNI-270): the freeze button. The page shows it only when every item is approved at its current
// revision. It runs freezeLevel on the server (the command line's freezeBank and the bank_freeze_level database function),
// which checks everything again and saves the version, or nothing. The request names the version that the button shows,
// and the freeze refuses any other, so a retry cannot save a second version. It also names the working copy that the page
// read, and the level name that the confirmation shows (both from the same row), and the freeze refuses when the level
// changed or has another name since. When the answer is lost after the write, the page says so and never says that
// nothing was saved.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SheetCapacity } from "@/lib/workbook-v2/build/freeze-bank";
import { CapacityTable } from "@/components/admin-bank-check";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";

interface FreezeAnswer { ok?: boolean; error?: string; problems?: string[]; version?: number; capacity?: SheetCapacity[]; warnings?: string[]; recovered?: boolean }
/** `name` and `sent` are the level name and version that the confirmation showed, kept with the answer, so a refresh that
 * loads another name or version never changes what the result says was saved. */
interface Shown { answer: FreezeAnswer; name: string; sent: number }

/** `levelName` is the raw level name (display_name) of the row that `copyVersion` covers. */
export function AdminBankFreeze({ levelId, levelName: raw, nextVersion, copyVersion }: { levelId: string; levelName: string; nextVersion: number; copyVersion: string }) {
  const levelName = levelLabel(raw);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const answer = shown?.answer ?? null;
  const freeze = async () => {
    if (!window.confirm(`Freeze ${levelName} as version ${nextVersion}? A frozen version can never be changed or deleted.`)) return;
    const [name, sent] = [levelName, nextVersion];
    const setAnswer = (got: FreezeAnswer) => setShown({ answer: got, name, sent });
    setBusy(true);
    setShown(null);
    try {
      const res = await fetch("/api/admin/bank-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "freeze", levelId, levelName: raw, copyVersion, version: nextVersion }) });
      const got = await res.json().catch(() => null) as FreezeAnswer | null;
      setAnswer(got ?? { ok: false, error: `The freeze gave no answer (${res.status}). Reload the page to see if version ${nextVersion} was saved.` });
      if (got?.ok) router.refresh();
    } catch { setAnswer({ ok: false, error: "The answer was lost. Reload the page to see if the version was saved." }); }
    finally { setBusy(false); }
  };
  return <div>
    <div className="adm-row">
      <button type="button" className="btn adm-btn" disabled={busy} onClick={freeze}>{busy ? "Freezing" : `Freeze ${levelName} as version ${nextVersion}`}</button>
    </div>
    {busy && <p role="status">The freeze checks and draws every sheet again. It can take a few minutes. Keep this page open.</p>}
    {shown && answer?.ok && <p role="status">{answer.recovered
      ? `${shown.name} version ${answer.version ?? shown.sent} is saved with the content that this freeze sent. The answer was lost, so the capacity report does not show here.`
      : `Saved ${shown.name} version ${answer.version ?? shown.sent}.`}</p>}
    {answer && !answer.ok && <div role="alert" className="adm-note">
      {answer.error ?? "The freeze found problems. Nothing was saved."}
      {answer.problems && <ul>{answer.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>}
    {answer?.capacity && <CapacityTable capacity={answer.capacity} />}
  </div>;
}
