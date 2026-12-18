"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/ds";
import { isBreakLength, type BreakRecord } from "@/lib/test-context";
import "./test-base.css";
import "./test-parts.css";

const BREAK_KEY = "unica-test-break-";
const seen = new Set<string>();
const pending = new Map<string, SavedBreak>();
const STATE_KEY = "unica-test-break-state-";
export interface SavedBreak {
  startedAt: number;
  end: Exclude<BreakRecord, { event: "shown" }> | null;
}

export function loadBreak(testId: string): SavedBreak | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(STATE_KEY + testId) ?? "null");
    if (value && Number.isFinite(value.startedAt) && value.startedAt > 0 &&
      (value.end === null || ((value.end?.event === "rested" || value.end?.event === "skipped") && isBreakLength(value.end.lengthMs)))) {
      return { startedAt: value.startedAt, end: value.end === null ? null : { event: value.end.event, lengthMs: value.end.lengthMs } };
    }
  } catch {
    // External (Browsers): localStorage/sessionStorage throws QuotaExceededError or SecurityError in private browsing or full storage.
  }
  return pending.get(testId) ?? null;
}

export function saveBreak(testId: string, state: SavedBreak): void {
  pending.set(testId, state);
  try {
    window.localStorage.setItem(STATE_KEY + testId, JSON.stringify(state));
  } catch {
  }
}

export function breakSeen(testId: string): boolean {
  if (seen.has(testId)) return true;
  try {
    return window.localStorage.getItem(BREAK_KEY + testId) === "1";
  } catch {
    return false;
  }
}

export function markBreakSeen(testId: string): void {
  seen.add(testId);
  try {
    window.localStorage.setItem(BREAK_KEY + testId, "1");
  } catch {
  }
}

export interface TestBreakProps {
  name: string;
  adaptive?: boolean;
  answered: number;
  total: number;
  onDone: (how: "rested" | "skipped") => void;
}

export function TestBreak({ name, adaptive = false, answered, total, onDone }: TestBreakProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const ended = useRef(false);
  const end = (how: "rested" | "skipped") => {
    if (ended.current) return;
    ended.current = true;
    onDone(how);
  };
  return (
    <section className="test-split test-break" aria-labelledby="test-break-title">
      <div className="test-pane test-pane-l is-msg">
        <p className="test-kicker">{adaptive ? `${answered} questions done` : `${answered} of ${total} done`}</p>
        <h1 id="test-break-title" ref={heading} tabIndex={-1} className="test-title">{adaptive ? `Time for a break, ${name}.` : `Halfway there, ${name}.`}</h1>
        <p className="test-lead">Take a short break if you want one. Stretch, get some water, then come back.</p>
        <div className="test-btns">
          <Button onClick={() => end("skipped")}>Keep going</Button>
          <Button variant="ghost" onClick={() => end("rested")}>I am back from my break</Button>
        </div>
      </div>
      <div className="test-pane test-pane-r test-field" aria-hidden>
        <div className="test-breath">
          <span className="test-breath-in">Breathe in</span>
          <span className="test-breath-out">Breathe out</span>
          <span className="test-breath-still">Take a slow breath</span>
        </div>
      </div>
    </section>
  );
}
