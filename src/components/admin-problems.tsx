"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { Tone } from "@/components/admin";
import { AREA_LINK, AREA_TEXT, STATUS_WORDS, linearLink, problemLine, type Problem, type ProblemAction, type ProblemStatus } from "@/lib/problems";
import "@/components/admin-problems.css";

const FAILED = "That did not save. Refresh this page before you try again.";
const TONE: Record<ProblemStatus, Tone> = { new: "bad", fixing: "info", fixed: "ok" };
const DONE: Record<ProblemAction, string> = { take: "You own this now.", release: "Back in New, for anyone to take.", fixed: "Marked fixed.", reopen: "Open again." };

function goTo(id: string | null, replace: boolean) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("problem", id);
  else url.searchParams.delete("problem");
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

const StatusChip = ({ status }: { status: ProblemStatus }) => <span className={`adm-chip is-${TONE[status]}`}>{STATUS_WORDS[status]}</span>;
const Owner = ({ name }: { name: string }) => <span className="fx-who"><i aria-hidden="true">{name.slice(0, 1)}</i>{name}</span>;

function Detail({ problem: p, now, busy, onAct }: { problem: Problem; now: Date; busy: boolean; onAct: (action: ProblemAction) => void }) {
  const place = AREA_LINK[p.area];
  const facts = [["What happened", p.what], ["Who it affects", p.affects], ["Likely cause", p.cause], ["Suggested fix", p.fix]] as const;
  const button = (action: ProblemAction, label: string, main = false) =>
    <button type="button" className={`btn adm-btn${main ? "" : " ghost"}`} disabled={busy} onClick={() => onAct(action)}>{label}</button>;
  return <>
    <div className="fx-row">
      <StatusChip status={p.status} />
      <span className="fx-sub">{AREA_TEXT[p.area]}</span>
      {p.owner && <Owner name={p.owner} />}
    </div>
    <h2>{p.title}</h2>
    <p className="fx-sub">{problemLine(p, now)}{p.cameBack && p.status !== "fixed" && ". It was fixed before and came back."}</p>
    <dl className="fx-facts">
      {facts.map(([label, text]) => text && <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
    </dl>
    <div className="fx-row">
      {p.status !== "fixed" && p.fixUrl && <a className="btn adm-btn" href={p.fixUrl} target="_blank" rel="noreferrer">Review the fix</a>}
      {p.status === "new" && button("take", "Take it", !p.fixUrl)}
      {p.status === "fixing" && (p.mine ? button("release", "Let go of it") : button("take", "Take over"))}
      {p.status !== "fixed" && button("fixed", "Mark fixed", p.status === "fixing" && p.mine && !p.fixUrl)}
      {p.status === "fixed" && button("reopen", "Open it again")}
    </div>
    <p className="fx-links">
      {place && <Link href={place.href} prefetch={false}>{place.label}</Link>}
      {p.status !== "fixed" && <a href={linearLink(p)} target="_blank" rel="noreferrer">Send to Linear</a>}
    </p>
  </>;
}

export function AdminProblems({ problems, now: at }: { problems: Problem[]; now: string }) {
  const router = useRouter();
  const now = new Date(at);
  const asked = useSearchParams().get("problem");
  const picked = problems.find((p) => p.id === asked) ?? null;
  const [showFixed, setShowFixed] = useState(picked?.status === "fixed");
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState("");
  const focusOn = useRef<string | null>(null);
  const open = problems.filter((p) => p.status !== "fixed"), fixed = problems.filter((p) => p.status === "fixed");
  const list = showFixed ? fixed : open;
  const shown = picked ?? list[0];

  function opened(section: HTMLElement | null) {
    if (!section || !picked || focusOn.current !== picked.id) return;
    focusOn.current = null;
    section.focus();
  }
  function pick(id: string) {
    setMessage("");
    focusOn.current = id;
    goTo(id, picked !== null);
  }
  function show(next: boolean) {
    setMessage(""); setShowFixed(next);
    if (picked) goTo(null, true);
  }
  async function act(p: Problem, action: ProblemAction) {
    if (saving || refreshing) return;
    setSaving(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/problems/${p.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const body = await response.json().catch(() => null) as { ok?: unknown; message?: unknown } | null;
      if (response.ok && body?.ok === true) {
        setMessage(action === "fixed" && p.source !== "team" ? "Marked fixed. It opens again by itself if it happens again." : DONE[action]);
        if (action === "fixed") goTo(null, true);
        if (action === "reopen") setShowFixed(false);
        startRefresh(() => router.refresh());
      } else setMessage(typeof body?.message === "string" ? body.message : FAILED);
    } catch { setMessage(FAILED); }
    finally { setSaving(false); }
  }

  return <>
    <div className="fx-tabs" role="group" aria-label="Which problems" data-picked={picked ? "" : undefined}>
      <button type="button" aria-pressed={!showFixed} onClick={() => show(false)}>Open <span>{open.length}</span></button>
      <button type="button" aria-pressed={showFixed} onClick={() => show(true)}>Fixed <span>{fixed.length}</span></button>
    </div>
    <p className="fx-note" role="status">{message}</p>
    {!shown ? <p className="fx-none">{showFixed ? "Nothing was fixed in the last 30 days." : "Nothing is broken right now. New problems appear here by themselves and in Slack."}</p>
      : <div className="fx-box" data-picked={picked ? "" : undefined}>
        <ul aria-label={showFixed ? "Fixed problems" : "Open problems"}>
          {list.map((p) => <li key={p.id}>
            <button type="button" aria-current={p.id === shown.id ? "true" : undefined} onClick={() => pick(p.id)}>
              <b>{p.title}</b>
              <span className="fx-sub">{problemLine(p, now)}</span>
              <span className="fx-row"><StatusChip status={p.status} />{p.owner && <Owner name={p.owner} />}</span>
            </button>
          </li>)}
        </ul>
        <section key={picked?.id ?? ""} ref={opened} tabIndex={-1} aria-label="The problem">
          <button type="button" className="fx-back" onClick={() => goTo(null, true)}>← All problems</button>
          <Detail problem={shown} now={now} busy={saving || refreshing} onAct={(action) => act(shown, action)} />
        </section>
      </div>}
  </>;
}
