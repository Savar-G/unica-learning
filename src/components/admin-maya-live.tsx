import Link from "next/link";
import { Empty, SectionHead, Tiles, type Tile } from "@/components/admin-blocks";
import { ADMIN_PATH } from "@/lib/admin-paths";
import { callsToRead, freshTries, LIVE_GOALS, liveSummary, type FreshCall, type FreshTries, type LiveEventKind, type LiveSummary, type LiveView } from "@/lib/maya-live-report";

const KIND_TEXT: Record<LiveEventKind, string> = {
  reply: "Answered", stop: "Stopped when cut off", heard: "Got the child's words", unheard: "Did not catch the child's words", check_in: "Checked in after a long quiet", wrong_math: "Said wrong math, then was told to correct it",
  unread_math: "Said math the check was not sure about", repeat: "Repeated a sentence", stuck: "Child was stuck", drawing: "Drew on the board", right: "Child got the right answer", wrong_answer: "Child gave a wrong answer",
  fresh_offered: "Offered a new question to try alone", fresh_right: "Child got the new question right", fresh_wrong: "Child got the new question wrong", safety: "Safety concern", unsafe: "Child asked for something unsafe",
  reader_failed: "The safety check did not answer", left: "Child left", rejoined: "Child came back", model_error: "The voice service had an error", closing: "Time was almost up",
};

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`);
const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "-");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const over = (value: number | null, goal: number) => (value !== null && value > goal ? ("warn" as const) : null);
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function speedTiles(s: LiveSummary): Tile[] {
  return [
    { key: "reply", label: "Time to answer", value: seconds(s.replyMedianMs), sub: `Half are faster. Slowest 5%: ${seconds(s.replyP95Ms)}. Goal: ${seconds(LIVE_GOALS.replyMedianMs)}.`, tone: over(s.replyMedianMs, LIVE_GOALS.replyMedianMs) },
    { key: "stop", label: "Stops when cut off", value: seconds(s.stopP95Ms), sub: s.stops ? `95% are faster, from ${count(s.stops, "time")}. Goal: ${seconds(LIVE_GOALS.stopP95Ms)}.` : "No child cut in", tone: over(s.stopP95Ms, LIVE_GOALS.stopP95Ms) },
    { key: "words", label: "Words reach the safety check", value: seconds(s.wordsP95Ms), sub: s.counts.heard ? `95% are faster, from ${count(s.counts.heard, "line")}. Goal: ${seconds(LIVE_GOALS.wordsP95Ms)}.` : "No lines yet", tone: over(s.wordsP95Ms, LIVE_GOALS.wordsP95Ms) },
    { key: "math", label: "Wrong math said", value: String(s.counts.wrong_math), sub: `Maya was told to correct each one. Could not be checked: ${s.counts.unread_math}.`, tone: s.counts.wrong_math ? "bad" : null },
  ];
}

function FreshNote({ fresh: f }: { fresh: FreshTries }) {
  const left = [f.again && `${count(f.again, "call")} about a question from an earlier call`, f.unhelped && `${count(f.unhelped, "offer")} with no help recorded in the call`].filter(Boolean).join(", ");
  if (!f.helped && !left) return null;
  return (
    <p className="adm-note">
      Children got the workbook answer in {count(f.helped, "call")} with help recorded at some point. Maya offered the easier question in {f.offered} and did not in {f.helped - f.offered}.
      {f.offered > 0 && ` Of those offers: ${f.right} right alone, ${f.wrong} wrong alone, ${f.assisted} with help or more talk before a clear answer, ${f.unclear} with an unclear or changed answer, ${f.silent} with no answer attempt recorded.`}
      {left && ` Left out: ${left}.`}
    </p>
  );
}

export function LiveOverview({ calls, capped, days }: { calls: readonly (FreshCall & { id: string })[]; capped: boolean; days: number }) {
  const s = liveSummary(calls);
  const read = callsToRead(calls);
  const per100 = s.sentences ? Math.round((s.counts.repeat / s.sentences) * 100) : 0;
  const fresh = freshTries(calls);
  const tried = fresh.right + fresh.wrong;
  return (
    <section aria-labelledby="mc-live">
      <SectionHead id="mc-live" title="How spoken calls are going" line={`Real families, last ${days} days.${capped ? " Counted from the newest calls only." : ""}`} />
      {s.calls === 0 ? <Empty>No spoken calls yet. The numbers show here after the first one.</Empty> : <>
        <Tiles label="Speed and math" tiles={speedTiles(s)} />
        <Tiles label="Teaching" tiles={[
          { key: "solved", label: "Questions solved", value: share(s.solved, s.calls), sub: `${s.solved} of ${s.calls} calls. ${s.independent} without help.` },
          { key: "fresh", label: "Easier question right, in calls with help", value: tried ? `${fresh.right} of ${tried}` : "-", sub: `${tried ? "Clear first tries alone" : "No clear first try alone yet"}, in the same call. This does not show lasting learning.` },
          { key: "repeat", label: "Repeated lines", value: `${per100}%`, sub: `Goal: under ${LIVE_GOALS.repeatsPer100}%. Children said they were stuck ${count(s.counts.stuck, "time")}.`, tone: over(per100, LIVE_GOALS.repeatsPer100) },
        ]} />
        <FreshNote fresh={fresh} />
        <Tiles label="Problems" tiles={[
          { key: "unheard", label: "Words not caught", value: String(s.counts.unheard), sub: "Times Maya asked a child to say it again" },
          { key: "technical", label: "Calls that broke", value: String(s.technical), sub: `${count(s.counts.model_error, "voice error")}. A child came back ${count(s.counts.rejoined, "time")}.`, tone: s.technical ? "bad" : null },
          { key: "safety", label: "Safety checks that failed", value: String(s.counts.reader_failed), sub: "Maya went silent and the call ended each time", tone: s.counts.reader_failed ? "warn" : null },
        ]} />
        {read.length > 0 && <>
          <h3 className="mc-sub">Read these calls first</h3>
          <ul className="mc-live-read">
            {read.map((c) => <li key={c.id}><Link href={`${ADMIN_PATH}/maya/${c.id}`}>{c.kinds.slice(0, 3).map((k) => KIND_TEXT[k]).join(". ")}</Link></li>)}
          </ul>
        </>}
      </>}
    </section>
  );
}

export function LiveCallReport({ live, childName }: { live: LiveView; childName: string | null }) {
  const name = childName ?? "the child";
  return (
    <section className="mc-record" aria-labelledby="mc-live-call">
      <h2 id="mc-live-call">How the talk went</h2>
      <Tiles label="Speed and math" tiles={speedTiles(live.summary)} />
      {live.moments.length === 0 ? <p className="adm-note">Nothing to note in this call.</p> : (
        <ol className="mc-live-moments">
          {live.moments.map((m, i) => <li key={i}><span className="adm-nowrap">{clock(m.at)}</span> <b>{KIND_TEXT[m.kind]}</b>{m.text && <span className="adm-sub">{m.text.replaceAll("{name}", name)}</span>}</li>)}
        </ol>
      )}
      {live.dropped > 0 && <p className="adm-note">{live.dropped} later moments were not saved.</p>}
      <p className="adm-note">Voice: <span className="adm-mono">{live.model} {live.voice}</span>. Math check: <span className="adm-mono">{live.checker ?? "none"}</span>.</p>
    </section>
  );
}
