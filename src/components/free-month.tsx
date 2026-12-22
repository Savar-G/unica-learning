"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FreeMonthState } from "@/lib/admin-free-month";
import { when } from "@/lib/admin-view";

const REFUSED: Record<string, string> = {
  plan_started: "This family's plan has started, so the free month can't change.",
  promised: "This family saved a card after we told them their first month is free, so it can't be taken back.",
};
const FAILED = "The change did not save. Try again.";

function status(s: FreeMonthState): string {
  const day = s.givenAt ? ` on ${when(s.givenAt)} Pacific` : "";
  if (s.given) {
    const why = s.source === "founder" ? `${s.givenBy ?? "A founder"} gave it${day}.`
      : s.source === "earlier_offer" ? "They saved a card or started a plan under the earlier offer."
      : "Their payment page promised it when they saved a card.";
    return `This family has the free month. ${why}`;
  }
  const taken = s.takenBackAt ? ` ${s.takenBackBy ?? "A founder"} took it back on ${when(s.takenBackAt)} Pacific.` : "";
  return `This family has no free month. Stripe charges the first payment when the plan starts.${taken}`;
}

export function FreeMonth({ parentId, state }: { parentId: string; state: FreeMonthState | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!state) return <p role="alert" className="adm-note">We could not read this family&apos;s free month. Reload this page.</p>;
  const on = !state.given;
  async function change() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/parents/${parentId}/free-month`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) });
      if (res.ok) { router.refresh(); return; }
      const body: unknown = await res.json().catch(() => null);
      const reason = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "";
      setError(REFUSED[reason] ?? FAILED);
    } catch { setError(FAILED); }
    finally { setBusy(false); }
  }
  const locked = state.planStarted ? REFUSED.plan_started : state.given && state.promised ? REFUSED.promised : null;
  return (
    <div className="adm-row">
      <span className="adm-note">{status(state)}</span>
      {locked ? <span className="adm-note">{locked}</span>
        : <button type="button" className="btn adm-btn" onClick={change} disabled={busy}>{busy ? "Saving..." : on ? "Give the free month" : "Take back the free month"}</button>}
      {error && <span role="alert" className="adm-note">{error}</span>}
    </div>
  );
}
