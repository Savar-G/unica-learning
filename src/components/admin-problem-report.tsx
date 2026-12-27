"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { AREA_TEXT, PROBLEM_AREAS } from "@/lib/problems";
import "@/components/admin-problems.css";

const FAILED = "Your report did not save. Try again.";

export function ReportProblem() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/problems", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const body = await response.json().catch(() => null) as { ok?: unknown; message?: unknown } | null;
      if (response.ok && body?.ok === true) { form.reset(); dialog.current?.close(); router.refresh(); }
      else setMessage(typeof body?.message === "string" ? body.message : FAILED);
    } catch { setMessage(FAILED); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="btn adm-btn ghost" onClick={() => { setMessage(""); dialog.current?.showModal(); }}>Report a problem</button>
    <dialog ref={dialog} className="fx-dialog" aria-labelledby="fx-report-title">
      <form onSubmit={send}>
        <h2 id="fx-report-title">Report a problem</h2>
        <label>What is broken?<input name="title" required maxLength={160} placeholder="Print button does nothing on iPhone" autoComplete="off" /></label>
        <label>Where?<select name="area" required defaultValue=""><option value="" disabled>Choose one</option>{PROBLEM_AREAS.map((a) => <option key={a} value={a}>{AREA_TEXT[a]}</option>)}</select></label>
        <label>What happened? (optional)<textarea name="what" rows={4} maxLength={2000} /></label>
        <p className="fx-sub">Leave out the names of children and parents.</p>
        <p className="fx-note" role="alert">{message}</p>
        <div className="fx-row">
          <button type="submit" className="btn adm-btn" disabled={busy}>{busy ? "Saving..." : "Add to the list"}</button>
          <button type="button" className="btn adm-btn ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  </>;
}
