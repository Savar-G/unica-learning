"use client";
import { useEffect, useSyncExternalStore } from "react";
import type { ProgressSnapshot, TestProgress } from "@/lib/admin-progress";
import "./admin-progress.css";

const POLL_MS = 5000;
const ACTIVE_MS = 3 * 60_000;

type Snapshot = { now: string; tests: Record<string, TestProgress | null> };
const watched = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshot: Snapshot = { now: new Date(0).toISOString(), tests: {} };
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;

const emit = () => listeners.forEach((l) => l());
const anyOpen = () => [...watched.keys()].some((id) => (id in snapshot.tests ? snapshot.tests[id]?.open === true : true));

function seed(s: ProgressSnapshot) {
  const newer = Date.parse(s.now) > Date.parse(snapshot.now);
  const missing = Object.entries(s.tests).filter(([id]) => !(id in snapshot.tests));
  if (!newer && missing.length === 0) return;
  snapshot = newer ? { now: s.now, tests: { ...snapshot.tests, ...s.tests } } : { now: snapshot.now, tests: { ...snapshot.tests, ...Object.fromEntries(missing) } };
  emit();
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function poll() {
  stop();
  if (busy || watched.size === 0 || document.visibilityState !== "visible" || !anyOpen()) return;
  busy = true;
  try {
    const ids = [...watched.keys()].filter((id) => !(id in snapshot.tests) || snapshot.tests[id]?.open === true);
    const res = await fetch("/api/admin/progress", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
    if (res.ok) {
      const next = (await res.json()) as ProgressSnapshot;
      snapshot = { now: next.now, tests: { ...snapshot.tests, ...Object.fromEntries(ids.map((id) => [id, next.tests[id] ?? null])) } };
      emit();
    }
  } catch {
  } finally {
    busy = false;
    schedule();
  }
}

function schedule() {
  if (timer || busy || watched.size === 0 || !anyOpen()) return;
  timer = setTimeout(poll, POLL_MS);
}

function onVisible() {
  if (document.visibilityState === "visible") void poll();
}

function watch(id: string): () => void {
  watched.set(id, (watched.get(id) ?? 0) + 1);
  if (watched.size === 1) document.addEventListener("visibilitychange", onVisible);
  schedule();
  return () => {
    const n = (watched.get(id) ?? 1) - 1;
    if (n > 0) watched.set(id, n);
    else watched.delete(id);
    if (watched.size === 0) {
      document.removeEventListener("visibilitychange", onVisible);
      stop();
    }
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function useProgress(id: string, initial: ProgressSnapshot, live: boolean): { p: TestProgress | null | undefined; now: string } {
  const s = useSyncExternalStore<Snapshot>(subscribe, () => snapshot, () => initial);
  useEffect(() => {
    seed(initial);
  }, [initial]);
  useEffect(() => (live ? watch(id) : undefined), [id, live]);
  return Date.parse(s.now) >= Date.parse(initial.now) && id in s.tests ? { p: s.tests[id], now: s.now } : { p: initial.tests[id], now: initial.now };
}

function span(fromIso: string, nowIso: string): string {
  const s = Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

const activeNow = (p: TestProgress, now: string) => p.open && Date.parse(now) - Date.parse(p.lastActivityAt) < ACTIVE_MS;

function Bar({ p }: { p: TestProgress }) {
  const pct = (n: number) => `${(100 * n) / Math.max(1, p.total)}%`;
  return (
    <span className="dash-prog-bar" role="img" aria-label={`${p.answered} of ${p.total} questions answered`}>
      <span className="dash-prog-fill" style={{ width: pct(p.answered) }} />
      {p.part1 < p.total && <span className="dash-prog-mark" style={{ left: pct(p.part1) }} />}
    </span>
  );
}

const Dot = ({ on }: { on: boolean }) => <span className={`dash-live-dot${on ? " is-on" : ""}`} aria-hidden />;

export function ProgressCell({ id, initial, live }: { id: string; initial: ProgressSnapshot; live: boolean }) {
  const { p, now } = useProgress(id, initial, live);
  if (!p) return null;
  const on = activeNow(p, now);
  const head = p.short;
  return (
    <span className="dash-prog-cell" title={`${p.text}. ${p.sinceText[0].toUpperCase()}${p.sinceText.slice(1)} ${span(p.since, now)} ago. ${p.answered} of ${p.total} answered.`}>
      <span className="dash-prog-head"><Dot on={on} />{head}</span>
      <Bar p={p} />
      {p.open && <span className="dash-sub">{on ? "active now" : `quiet ${span(p.lastActivityAt, now)}`}</span>}
    </span>
  );
}

export function ProgressPanel({ id, initial, live }: { id: string; initial: ProgressSnapshot; live: boolean }) {
  const { p, now } = useProgress(id, initial, live);
  if (!p) return null;
  const on = activeNow(p, now);
  return (
    <div className="dash-prog">
      <p className="dash-prog-status">
        <Dot on={on} />
        <b>{p.open ? (on ? "Active now" : `Quiet for ${span(p.lastActivityAt, now)}`) : p.phase === "finished" ? "Finished" : "Closed"}</b>
        {p.open && live && <span className="dash-muted"> · updates every {POLL_MS / 1000} s</span>}
      </p>
      <p className="dash-prog-text">{p.text}{p.open && <span className="dash-muted"> · {p.sinceText} {span(p.since, now)} ago</span>}</p>
      <Bar p={p} />
      <p className="dash-prog-legend dash-muted">
        {p.answered} of {p.total} answered · Part 1: {Math.min(p.answered, p.part1)} of {p.part1} · Part 2: {Math.min(Math.max(0, p.answered - p.part1), p.total - p.part1 - p.part3)} of {p.total - p.part1 - p.part3}
        {p.part3 > 0 && <> · Part 3: {Math.max(0, p.answered - (p.total - p.part3))} of {p.part3}</>}
        {p.facts && <> · Quick facts: {p.facts.answered}{p.facts.done ? "" : " so far"}</>}
      </p>
      {p.current && (
        <p className="dash-prog-q">
          <span className="dash-kicker">{p.open ? "Next question to answer" : "Stopped before"}: question {p.current.number}, {p.current.part}</span>
          {p.current.prompt ?? "-"}
        </p>
      )}
      {p.open && p.phase === "question" && <p className="dash-sub">The site counts answers, not screens: the child may be looking back at an earlier question.</p>}
    </div>
  );
}
