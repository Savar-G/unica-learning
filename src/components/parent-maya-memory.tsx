"use client";

import Link from "next/link";
import { useState } from "react";
import { MEMORY_VERSION, preferences, isPreference, savedRevision, type MemoryAction, type MemoryPanel } from "@/lib/maya-memory-settings";
import "./parent-maya-memory.css";

export function ParentMayaMemory({ child, name, initial }: { child: string; name: string; initial: MemoryPanel | null }) {
  const [panel, setPanel] = useState(initial);
  const [choice, setChoice] = useState(initial?.preference ?? "auto");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"disable" | "clear" | null>(null);

  async function save(action: MemoryAction) {
    if (pending || !panel) return;
    setPending(true);
    setStatus("");
    setError("");
    const preference = action === "preference" ? choice : "auto";
    try {
      const result = await fetch("/api/account/maya-memory", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ child, action, version: MEMORY_VERSION, revision: panel.revision, preference }),
      });
      if (result.status === 409) return setError("These settings changed. Reload the page to see the latest choice.");
      if (result.status === 423) return setError("Close the child’s desk before saving.");
      if (!result.ok) throw new Error();
      const revision = savedRevision(await result.json(), panel.revision);
      if (revision === null) throw new Error();
      if (action === "enable") {
        window.location.reload();
        return;
      }
      setPanel({ ...panel, enabled: action !== "disable", revision, preference, insights: action === "preference" ? panel.insights : [] });
      setChoice(preference);
      setConfirm(null);
      setStatus(action === "preference" ? "Saved for the next session." :
        action === "disable" ? "Memory is off and has been cleared." : "Memory cleared. Maya will start fresh next time.");
    } catch {
      setError("We couldn’t confirm that change. Reload the page to check, then try again.");
    } finally {
      setPending(false);
    }
  }

  const change = (action: typeof confirm) => {
    setStatus("");
    setError("");
    setConfirm(action);
  };
  return <section className="maya-memory" aria-labelledby="memory-heading" aria-busy={pending}>
    <header>
      <h2 id="memory-heading">Maya’s memory</h2>
      {panel && <span className="memory-state">{panel.enabled ? "On" : "Off"}</span>}
    </header>
    {!panel ? <p>Memory settings are unavailable. Reload the page to try again.</p> :
      !panel.notice ? <>
        <p>Memory is part of Maya. When you agree to the family notice, memory starts automatically for each eligible child unless you’ve turned it off.</p>
        <Link href="/account/maya-notice">Read the Maya notice</Link>
      </> : !panel.enabled ? <>
        <p>Memory is off for {name}. If you turn it back on, Maya will start fresh with new work.</p>
        <button className="btn" disabled={pending} onClick={() => save("enable")}>Turn memory back on for {name}</button>
      </> : <>
        <p>Maya uses what {name} has practised to decide when to offer a hint and when to let {name} try first. You can change this for {name} at any time.</p>
        {panel.insights.length ? panel.insights.map((item, i) => <article key={i}>
          <h3>{item.title}</h3>
          <span className="memory-date">Last practice on {item.lastPractice}</span>
          <p>{[item.strength, item.practice, item.question, item.method, item.later].filter(Boolean).join(" ")}</p>
          <p><strong>Next time</strong> {item.next}</p>
        </article>) : <p>As {name} works through new questions, you’ll see what’s going well and where a hint might help.</p>}
        <div className="memory-preference">
          <label htmlFor="maya-preference">How should Maya start helping?</label>
          <select id="maya-preference" value={choice} disabled={pending || !!confirm} onChange={event => {
            const value = event.target.value;
            if (isPreference(value)) setChoice(value);
            change(null);
          }}>{Object.entries(preferences).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select>
          <button className="btn" disabled={pending || !!confirm || choice === panel.preference} onClick={() => save("preference")}>Save preference</button>
        </div>
        {!confirm ? <div className="memory-actions">
          <button disabled={pending} onClick={() => change("clear")}>Clear memory</button>
          <button disabled={pending} onClick={() => change("disable")}>Turn off memory</button>
        </div> : <div className="memory-confirm" role="group" aria-label="Confirm change">
          <p>{confirm === "clear" ? `Clear memory for ${name} and leave it on?` : `Turn off memory for ${name} and clear it?`} Maya will forget past suggestions and your preference for future sessions. Chats, notes and learning records stay in your account.</p>
          <div className="memory-actions">
            <button className="btn" disabled={pending} onClick={() => save(confirm)}>{confirm === "clear" ? "Yes, clear memory" : "Yes, turn off"}</button>
            <button disabled={pending} onClick={() => change(null)}>Cancel</button>
          </div>
        </div>}
      </>}
    {error && <p role="alert">{error}</p>}
    <div role="status">{pending ? "Saving…" : status}</div>
  </section>;
}
