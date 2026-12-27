import Link from "next/link";
import type { ReactNode } from "react";
import type { Finished } from "@/lib/maya-call-note";
import { noteSentences, noteTranscriptLines } from "@/lib/maya-call-note-display";
import { CHAT_MESSAGES, type ChatUsage } from "@/lib/maya-chat";
import { parentSpendLine } from "@/lib/maya-spend";
import { notePath, notesPath, notePlace, sessionDay, sessionKind, sessionTiming, sessionWhen, type ParentNote, type ParentNoteSession } from "@/lib/parent-maya-notes";
import type { FamilyZone } from "@/lib/family-time";
import { FactLine } from "@/components/fact-line";
import { SupportPage } from "@/components/support-page";
import { ListRow, ListRows, ParentCard, ParentPage, StatusTag, type PageParent, type StatusTone } from "@/components/parent-ui";
import "./parent-maya-notes.css";

const RESULTS: Record<Finished, string> = {
  on_own: "Finished alone", with_help: "Finished with help", answer_given: "Maya gave the answer", not_finished: "Not finished",
};

const RESULT_TONES: Record<Finished, StatusTone> = {
  on_own: "good", with_help: "learning", answer_given: "neutral", not_finished: "neutral",
};

export function NoteTag({ note }: { note: ParentNote }) {
  return <StatusTag tone={RESULT_TONES[note.facts.finished]}>{RESULTS[note.facts.finished]}</StatusTag>;
}

const channelWords = (note: ParentNote, s: string) => note.channel === "chat" ? s.replace(/\bcall\b/g, "chat").replace(/\bCall\b/g, "Chat") : s;

export function NoteRow({ note, name, zone }: { note: ParentNote; name: string; zone: FamilyZone }) {
  const [first] = noteSentences({ sentences: note.sentences.slice(1, 2).map((s) => channelWords(note, s)), warm: null }, name);
  const place = notePlace(note);
  const meta = `${sessionTiming(note, zone)}, ${place.charAt(0).toLowerCase()}${place.slice(1)}.${first ? ` ${first}` : ""}`;
  return <ListRow title={<>{sessionKind(note)} on <time dateTime={note.startedAt}>{sessionDay(note, zone)}</time></>} meta={meta} status={<NoteTag note={note} />} href={notePath(note)} />;
}

export function MayaChatToday({ name, chat }: { name: string; chat: ChatUsage }) {
  const spend = chat.spend ? parentSpendLine(chat.spend, name) : null;
  const used = Math.min(CHAT_MESSAGES, Math.max(0, chat.used));
  return (
    <ParentCard title="Maya chat today" labelledBy="maya-chat-h" className="maya-chat-today">
      <p className="maya-chat-left"><span className="maya-chat-n">{chat.left}</span> of {CHAT_MESSAGES} messages left</p>
      <span className="maya-chat-bar" aria-hidden="true"><i style={{ width: `${Math.round((used / CHAT_MESSAGES) * 100)}%` }} /></span>
      <p className="maya-chat-say">{chat.left > 0 ? `${name} used ${chat.used} today.` : `${name} used all ${CHAT_MESSAGES} chat messages today.`} Chat starts again at <b>{chat.backAt}</b>.</p>
      {spend && <p className="maya-chat-say" role="status">{spend}</p>}
    </ParentCard>
  );
}

export function ParentNotesList({ title, parent, name, notes, zone, chat, memory, empty, nav }: {
  title: string; parent?: PageParent; name: string; notes: readonly ParentNote[]; zone: FamilyZone; chat?: ChatUsage | null; memory?: ReactNode; empty: string; nav?: ReactNode;
}) {
  return (
    <ParentPage title={title} parent={parent} className="maya-page">
      <div className={chat ? "maya-grid" : "maya-grid maya-grid-one"}>
        <ParentCard title="Notes from Maya" labelledBy="maya-notes-h">
          {notes.length ? <ListRows>{notes.map((note) => <NoteRow key={note.call_id} note={note} name={name} zone={zone} />)}</ListRows> : <p className="maya-empty">{empty}</p>}
          {nav}
        </ParentCard>
        {chat && <MayaChatToday name={name} chat={chat} />}
      </div>
      {memory && <div className="pd-legacy support-page">{memory}</div>}
    </ParentPage>
  );
}

export function NoteResult({ note }: { note: ParentNote }) {
  return <span className={`maya-note-result is-${note.facts.finished}`}>{RESULTS[note.facts.finished]}</span>;
}

export function NoteText({ note, name }: { note: ParentNote; name: string }) {
  const words = (s: string) => channelWords(note, s);
  const sentences = noteSentences({ sentences: note.sentences.slice(1).map(words), warm: note.warm ? words(note.warm) : null }, name);
  return <div className="maya-note-text">{sentences.map((s, i) => <p key={i} className={note.warm && i === sentences.length - 1 ? "maya-note-warm" : undefined}>{s}</p>)}</div>;
}

export function NoteCard({ note, name, zone, latest = false }: { note: ParentNote; name: string; zone: FamilyZone; latest?: boolean }) {
  return <section className={latest ? "maya-note-latest" : "maya-note-item"} aria-label={`${latest ? "Latest note" : "Note"} from Maya for ${name}`}>
    {latest && <h3>Latest note from Maya</h3>}
    <div className="maya-note-card">
      <div className="maya-note-head">
        <b>{sessionKind(note)}</b><time dateTime={note.startedAt}>{sessionWhen(note, zone)}</time>
      </div>
      <div className="maya-note-details"><NoteResult note={note} /><span>{notePlace(note)}</span></div>
      <NoteText note={note} name={name} />
      <div className="maya-note-links">
        <Link href={notePath(note)}>Read the {sessionKind(note).toLowerCase()}</Link>
        {latest && <Link href={notesPath(note.child_id)}>All notes</Link>}
      </div>
    </div>
  </section>;
}

function elapsed(second: number) {
  const whole = Math.max(0, Math.floor(second));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function NoteTranscript({ note, name }: { note: ParentNoteSession; name: string }) {
  const lines = noteTranscriptLines(note, name);
  return <section className="maya-note-transcript" aria-labelledby="maya-transcript-title">
    <h2 id="maya-transcript-title">What {name} and Maya said</h2>
    {lines.length ? <ol>{lines.map((line, i) => line.speaker === "note"
      ? <li key={i} className="maya-note-marker"><FactLine items={[elapsed(line.second), line.text]} /></li>
      : <li key={i} className={`maya-note-line is-${line.speaker}`}>
        <span className="maya-note-avatar" aria-hidden="true">{line.speaker === "maya"
          // eslint-disable-next-line @next/next/no-img-element -- Existing small local avatar; no layout change on load.
          ? <img src="/desk/maya.webp" alt="" width="36" height="36" /> : name.slice(0, 1)}</span>
        <div><div className="maya-note-speaker"><FactLine items={[line.speaker === "maya" ? "Maya" : name, elapsed(line.second)]} /></div><p>{line.text}</p></div>
      </li>)}</ol> : <p>The words from this {sessionKind(note).toLowerCase()} are not available.</p>}
  </section>;
}

export function ParentSessionView({ note, name, zone, back = { href: "/account", label: "← Back to your account" }, parent }: {
  note: ParentNoteSession; name: string; zone: FamilyZone; back?: { href: string; label: string }; parent?: PageParent;
}) {
  if (parent) {
    const kind = sessionKind(note);
    return <ParentPage title={`${kind} on ${sessionDay(note, zone)}`} parent={parent} className="maya-page maya-session">
      <ParentCard title={`${kind} with Maya`} labelledBy="maya-session-h">
        <p className="maya-session-when"><FactLine items={[<time key="when" dateTime={note.startedAt}>{sessionTiming(note, zone)}</time>, notePlace(note)]} /></p>
        <div className="maya-session-sum">
          <NoteText note={note} name={name} />
          <dl className="maya-session-facts">
            {note.facts.question.text && <><dt>Question</dt><dd><span className="maya-note-question">{note.facts.question.text}</span></dd></>}
            <dt>Result</dt><dd><NoteTag note={note} /></dd>
            <dt>{kind} length</dt><dd>{note.facts.minutes} {note.facts.minutes === 1 ? "minute" : "minutes"}</dd>
          </dl>
        </div>
      </ParentCard>
      <ParentCard>
        <NoteTranscript note={note} name={name} />
      </ParentCard>
      <p className="maya-session-foot">Maya is an AI math helper.{note.channel === "call" && " We keep the words of the call, never a recording."}</p>
      {parent.href !== notesPath(note.child_id) && <p className="maya-session-foot"><Link href={notesPath(note.child_id)}>All notes for {name}</Link></p>}
    </ParentPage>;
  }
  return <SupportPage title={`${name}'s ${sessionKind(note).toLowerCase()} with Maya`}>
    <Link className="maya-notes-back" href={back.href}>{back.label}</Link>
    <p><FactLine items={[<time key="when" dateTime={note.startedAt}>{sessionWhen(note, zone)}</time>, notePlace(note)]} /></p>
    <div className="maya-note-summary">
      <NoteText note={note} name={name} />
      <dl className="maya-note-facts">
        {note.facts.question.text && <><dt>Question</dt><dd><span className="maya-note-question">{note.facts.question.text}</span></dd></>}
        <dt>Result</dt><dd><NoteResult note={note} /></dd>
        <dt>{sessionKind(note)} length</dt><dd>{note.facts.minutes} {note.facts.minutes === 1 ? "minute" : "minutes"}</dd>
      </dl>
    </div>
    <NoteTranscript note={note} name={name} />
    <p className="maya-note-footnote">Maya is an AI math helper.{note.channel === "call" && " We keep the words of the call, never a recording."}</p>
    <nav className="maya-notes-nav" aria-label="More notes"><Link href={notesPath(note.child_id)}>All notes for {name} →</Link></nav>
  </SupportPage>;
}
