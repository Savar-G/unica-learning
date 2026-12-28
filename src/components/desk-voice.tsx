"use client";
import { recordActivity } from "@/lib/customer-activity-client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Avatar, Icon } from "@/components/desk-icons";
import { MayaBoard } from "@/components/maya-board";
import { MicMeter } from "@/components/mic-meter";
import { clock, useMayaVoiceRoom, useMicCheck, type MayaState } from "@/components/maya-voice-room";
import type { BoardSnapshot } from "@/lib/board-protocol";
import type { PlayStep } from "@/lib/board-svg";
import {
  afterCallLine, leftWhileLive, MIC_LINE, replayVoiceBoard, roomErrorLine, startErrorLine, voiceLeftLine, voiceScreen, voiceWeekUsed, voiceWeekUsedLine,
  type VoiceBoardReplay, type VoiceFlow,
} from "@/lib/desk-voice-screen";
import type { DeskVoiceCall, DeskVoiceReply, VoiceTicket, VoiceUsage } from "@/lib/maya-voice-desk";
import { withNewLines, type NewLines } from "@/lib/maya-voice-lines";
import { voiceStartTrace } from "@/lib/maya-voice-start-trace";

const MAYA_TEXT: Record<Exclude<MayaState, null>, string> = { listening: "Maya is listening", thinking: "Maya is thinking", speaking: "Maya is speaking" };
const EMPTY_BOARD = { steps: [] as PlayStep[], viewBox: "0 0 1000 1000" };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const PREMADE_LIFE_MS = 60_000;
const CANCEL_WAIT_MS = 5000;
const END_READS_MS = 10_000;

type VoiceQuestion = { source: "workbook"; workbookId: string; page: number; question: number };
type VoiceRequest =
  | { type: "start"; id: string; question: VoiceQuestion }
  | { type: "token" | "read" | "cancel"; id: string };

interface Premade {
  id: string;
  state: "starting" | "ready" | "taken" | "dropped";
  sent: boolean;
  answer: Promise<DeskVoiceReply | null>;
  reply: DeskVoiceReply | null;
  readyAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

async function post(body: VoiceRequest, keepalive = false): Promise<DeskVoiceReply | null> {
  try {
    const res = await fetch("/api/desk/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...(keepalive ? { keepalive: true } : {}) });
    return (await res.json()) as DeskVoiceReply;
  } catch {
    return null;
  }
}

export function useDeskVoice(initial: { usage: VoiceUsage } | null, at: { book: string; page: number; question: number | null; child?: string }) {
  const [usage, setUsage] = useState<VoiceUsage | null>(initial?.usage ?? null);
  const [flow, setFlow] = useState<VoiceFlow>("idle");
  const [call, showCall] = useState<DeskVoiceCall | null>(null);
  const held = useRef<DeskVoiceCall | null>(null);
  const setCall = useCallback((next: DeskVoiceCall | null) => { held.current = next; showCall(next); }, []);
  const [callId, setCallId] = useState("");
  const [startError, setStartError] = useState<string | null>(null);
  const [hungUp, setHungUp] = useState(false);
  const [board, setBoard] = useState(EMPTY_BOARD);
  const [shown, setShown] = useState(0);
  const [base, setBase] = useState<VoiceUsage | null>(null);
  const mic = useMicCheck();
  const { release: releaseMic } = mic;
  const ticket = useRef<VoiceTicket | null>(null);
  const live = useRef({ id: "", hungUp: false });
  const replay = useRef<VoiceBoardReplay | null>(null);
  const premade = useRef<Premade | null>(null);
  const [joinEarly, setJoinEarly] = useState<string | null>(null);
  const cancelling = useRef<Promise<unknown>>(Promise.resolve());
  const loose = useRef(new Set<string>());
  const opened = useRef("");
  const questionKey = `${at.book}:${at.page}:${at.question}`;

  const keep = useCallback((next: DeskVoiceCall | null | undefined) => {
    const prev = held.current;
    if (next && next.id === live.current.id && !(prev && (prev.ended || prev.revision > next.revision))) setCall(next);
  }, [setCall]);

  const read = useCallback(async () => {
    const id = live.current.id;
    if (!id) return;
    const r = await post({ type: "read", id });
    if (!r || live.current.id !== id) return;
    if (r.usage) setUsage(r.usage);
    keep(r.call);
  }, [keep]);

  const follow = async (id: string) => {
    const reads = async () => {
      for (const ms of [300, 1200, 3000]) {
        await wait(ms);
        if (live.current.id !== id) return;
        await read();
      }
    };
    await Promise.race([reads(), wait(END_READS_MS)]);
  };

  const settle = (r: DeskVoiceReply | null) => {
    if (r?.usage && r.call?.ended && !live.current.id) setUsage(r.usage);
  };

  const onLines = (more: NewLines, revision: number): boolean => {
    const prev = held.current;
    if (!prev || prev.ended || prev.id !== live.current.id) return false;
    if (revision < prev.revision) return true;
    const transcript = withNewLines(prev.transcript, more);
    if (transcript) setCall({ ...prev, transcript, started: true, revision: Math.max(prev.revision, revision) });
    return transcript !== null;
  };

  const room = useMayaVoiceRoom({
    callId,
    async getTicket() {
      const first = ticket.current;
      ticket.current = null;
      if (first) return first;
      const r = await post({ type: "token", id: callId });
      if (!r?.ticket) throw new Error(r?.error ?? "failed");
      return r.ticket;
    },
    onUpdate: read,
    onLines,
    async onEnded(id) {
      await follow(id);
      if (live.current.id === id && live.current.hungUp) setFlow((f) => (f === "call" ? "after" : f));
    },
    onBoard(snapshot: BoardSnapshot, restored: boolean) {
      if (!callId || callId !== live.current.id) return;
      const previous = restored ? null : replay.current;
      const next = replayVoiceBoard(snapshot, previous);
      const drawn = previous?.board.steps.length;
      if (!next || next.board.steps.length === drawn) return;
      setShown(restored ? next.board.steps.length : drawn ?? 0);
      replay.current = next;
      setBoard(next.board);
    },
  });

  const { prepare, leave } = room;

  const forget = () => {
    live.current.id = "";
    live.current.hungUp = false;
    replay.current = null;
    ticket.current = null;
    setHungUp(false);
    setCall(null);
    setBoard(EMPTY_BOARD);
    setShown(0);
    setBase(null);
  };

  const renew = useCallback(() => {
    const id = crypto.randomUUID();
    replay.current = null;
    live.current.id = id;
    setCallId(id);
    return id;
  }, []);

  const cancel = useCallback((id: string, keepalive = false) => {
    loose.current.add(id);
    const sent = post({ type: "cancel", id }, keepalive).then((r) => {
      if (r?.call?.status === "ended") loose.current.delete(id);
      return r;
    });
    cancelling.current = sent;
    return sent;
  }, []);

  const drop = useCallback((keepalive = false) => {
    const p = premade.current;
    if (!p) return;
    premade.current = null;
    const was = p.state;
    p.state = "dropped";
    if (p.timer) clearTimeout(p.timer);
    ticket.current = null;
    setJoinEarly(null);
    leave();
    if (!p.sent) return;
    if (was !== "starting") return void cancel(p.id, keepalive);
    if (keepalive) void cancel(p.id, true);
    cancelling.current = p.answer.then((r) => (!r || r.call?.status === "live" ? cancel(p.id, keepalive) : null));
  }, [cancel, leave]);

  const startCall = useCallback(async (id: string, question: VoiceQuestion) => {
    await Promise.race([cancelling.current, wait(CANCEL_WAIT_MS)]);
    try { voiceStartTrace().mark(id, null, "call_start_begin"); } catch {}
    const r = await post({ type: "start", id, question }).then((a) => {
      try { voiceStartTrace().mark(id, null, "call_start_end", { ok: !!a?.ticket }); } catch {}
      return a;
    });
    if ((r?.error !== "busy" && r?.error !== "voice_week_used") || r.call) return r;
    let freed = false;
    for (const other of [...loose.current]) {
      if (other === id) continue;
      const seen = await post({ type: "read", id: other });
      if (seen?.call?.status === "live" && !seen.call.started) freed = (await cancel(other))?.call?.status === "ended" || freed;
      else if (seen?.call || seen?.error === "not_found") loose.current.delete(other);
    }
    return freed ? post({ type: "start", id, question }) : r;
  }, [cancel]);

  const refuse = (r: DeskVoiceReply | null) => {
    releaseMic();
    if (r?.usage) setUsage(r.usage);
    setStartError(startErrorLine(r?.error, r?.usage ?? usage));
    live.current.id = "";
    setFlow("idle");
  };

  const premake = (id: string, question: VoiceQuestion) => {
    const p: Premade = { id, state: "starting", sent: false, answer: Promise.resolve(null), reply: null, readyAt: 0, timer: null };
    premade.current = p;
    p.answer = (async () => {
      await Promise.race([cancelling.current, wait(CANCEL_WAIT_MS)]);
      if (p.state === "dropped") return null;
      p.sent = true;
      return startCall(id, question);
    })();
    void p.answer.then((r) => {
      if (p.state !== "starting") return;
      premade.current = null;
      p.state = "dropped";
      if (!r) {
        void cancel(id);
        renew();
        return;
      }
      if (!r.call || !r.ticket) return refuse(r);
      premade.current = p;
      p.state = "ready";
      p.reply = r;
      p.readyAt = Date.now();
      ticket.current = r.ticket;
      p.timer = setTimeout(() => {
        if (premade.current !== p) return;
        drop();
        renew();
      }, PREMADE_LIFE_MS);
      setJoinEarly(id);
    });
  };
  const take = (p: Premade) => {
    p.state = "taken";
    if (p.timer) clearTimeout(p.timer);
    premade.current = null;
    setJoinEarly(null);
  };

  const open = async (before?: () => Promise<boolean>) => {
    if (at.child) recordActivity("maya_voice_attempt", "desk", at.child, at.book);
    const q = at.question;
    if (!initial || flow !== "idle" || q === null || voiceWeekUsed(usage)) return;
    if (before && !(await before())) return;
    forget();
    const id = renew();
    opened.current = questionKey;
    setStartError(null);
    setFlow("mic");
    void mic.check();
    premake(id, { source: "workbook", workbookId: at.book, page: at.page, question: q });
  };

  const recheck = () => {
    void mic.check();
    if (flow === "mic" && !premade.current && at.question !== null) premake(callId, { source: "workbook", workbookId: at.book, page: at.page, question: at.question });
  };

  const closeMic = useCallback(() => {
    drop();
    releaseMic();
    live.current.id = "";
    setFlow("idle");
  }, [drop, releaseMic]);

  const begin = async () => {
    if (flow !== "mic" || mic.state !== "working" || at.question === null) return;
    const id = callId;
    const p = premade.current?.id === id ? premade.current : null;
    room.markTap("start_the_call", p?.state === "ready" ? "ready" : p ? "starting" : "none");
    setBase(usage);
    releaseMic();
    if (p?.state === "ready" && p.reply?.call) {
      take(p);
      if (p.reply.usage) setUsage(p.reply.usage);
      setCall(p.reply.call);
      setFlow("call");
      void room.connect();
      return;
    }
    setFlow("starting");
    if (p) take(p);
    const r = p ? await p.answer : await startCall(id, { source: "workbook", workbookId: at.book, page: at.page, question: at.question });
    if (live.current.id !== id) {
      if (!r || r.call?.status === "live") void cancel(id);
      return;
    }
    if (!r?.call || !r.ticket) {
      if (!r) void cancel(id);
      return refuse(r);
    }
    if (r.usage) setUsage(r.usage);
    ticket.current = r.ticket;
    setCall(r.call);
    setFlow("call");
    void room.connect();
  };

  useEffect(() => {
    if (flow !== "mic" || !joinEarly || joinEarly !== callId) return;
    void prepare();
    return leave;
  }, [flow, joinEarly, callId, prepare, leave]);

  const micBad = mic.state === "blocked" || mic.state === "none" || mic.state === "failed";
  useEffect(() => {
    if (flow !== "mic" || !micBad || !premade.current) return;
    drop();
    renew();
  }, [flow, micBad, drop, renew]);

  useEffect(() => {
    if (flow === "mic" && opened.current !== questionKey) closeMic();
  }, [flow, questionKey, closeMic]);

  useEffect(() => {
    if (flow !== "mic") return;
    const hide = () => {
      if (!premade.current) return;
      drop(true);
      renew();
    };
    const shown = () => {
      const p = premade.current;
      if (document.visibilityState !== "visible" || p?.state !== "ready" || Date.now() - p.readyAt < PREMADE_LIFE_MS) return;
      drop();
      renew();
    };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [flow, drop, renew]);

  useEffect(() => {
    const current = live.current;
    return () => {
      drop(true);
      current.id = "";
    };
  }, [drop]);

  const hangUp = () => {
    live.current.hungUp = true;
    setHungUp(true);
    void room.hangUp("button");
  };

  const tryAgain = () => {
    room.markTap("try_again");
    live.current.hungUp = false;
    setHungUp(false);
    void room.connect();
  };

  const stop = async () => {
    const id = callId;
    setHungUp(true);
    void room.hangUp();
    if (!held.current?.started) {
      const answer = cancel(id);
      if (flow === "call") {
        const r = await Promise.race([answer, wait(CANCEL_WAIT_MS).then(() => null)]);
        if (live.current.id !== id) return;
        keep(r?.call);
      }
      if (!held.current?.started) {
        if (base) setUsage(base);
        forget();
        setFlow("idle");
        void answer.then(settle);
        return;
      }
    }
    setFlow("after");
    void follow(id);
  };

  const done = () => {
    const id = live.current.id;
    if (base) setUsage({ ...base, usedSeconds: base.usedSeconds + room.seconds, leftSeconds: leftWhileLive(base, room.seconds) });
    forget();
    setFlow("idle");
    if (id) void post({ type: "read", id }).then(settle);
  };

  const counting = base !== null && (flow === "starting" || flow === "call" || flow === "after");
  const liveLeft = counting && base ? leftWhileLive(base, room.seconds) : null;
  const screen = voiceScreen({ flow, phase: room.phase, callEnded: call?.ended === true, hungUp, error: room.error });
  return {
    enabled: initial !== null, usage, liveLeft, flow, screen, call, mic, room: { phase: room.phase, maya: room.maya, reconnectSlow: room.reconnectSlow, error: room.error, seconds: room.seconds, fakeSpeech: room.fakeSpeech, sending: room.sending, hearing: room.hearing, say: room.say },
    audioHost: room.audioHost, startError, board, shown,
    engaged: flow !== "idle",
    showBoard: flow === "call" || flow === "after",
    picked: at.question !== null,
    open, recheck, closeMic, begin, hangUp, tryAgain, stop, done,
  };
}
export type DeskVoiceState = ReturnType<typeof useDeskVoice>;

export function VoiceLimit({ state }: { state: DeskVoiceState }) {
  if (!state.enabled || !state.usage) return null;
  return <div><dt><Icon name="phone" size={14} />Calls</dt><dd>{voiceLeftLine(state.liveLeft ?? state.usage.leftSeconds) ?? "Used this week"}</dd></div>;
}

export function VoiceTranscript({ state }: { state: DeskVoiceState }) {
  const { call } = state;
  if (!call) return null;
  const hearing = state.flow === "call" ? state.room.hearing : null;
  return <>{call.transcript.map((line, i) => (
    <p key={`${call.id}-${i}`} className={`desk-bubble${line.speaker === "child" ? " desk-child-bubble" : ""}`}>
      <span className="sr-only">{line.speaker === "child" ? "You" : "Maya"}: </span>{line.text}
    </p>
  ))}
  {hearing && <p className="desk-bubble desk-child-bubble desk-hearing" aria-hidden="true">{hearing}</p>}</>;
}

export function VoiceBoard({ state, still }: { state: DeskVoiceState; still: boolean }) {
  const { board, shown } = state;
  return (
    <section className="desk-board" id="voice-board" aria-labelledby="desk-board-title">
      <header>
        <h2 id="desk-board-title">Our board</h2>
        <p><Avatar size={22} />Maya draws here</p>
      </header>
      <div className="desk-board-body desk-board-solo">
        <div className="desk-canvas">
          {board.steps.length > 0 && <MayaBoard steps={board.steps} viewBox={board.viewBox} instant={still} shown={shown} label="Maya's drawing for your question" />}
          <p className="desk-caption">{board.steps.length > 0 ? "Follow each step. Then write on your paper." : "Maya writes here while she talks."}</p>
        </div>
      </div>
    </section>
  );
}

function AudioHost({ attach }: { attach: (el: HTMLDivElement | null) => void }) {
  return <div ref={attach} hidden />;
}

export function VoiceControls({ state, beforeOpen }: { state: DeskVoiceState; beforeOpen?: () => Promise<boolean> }) {
  const { screen, usage, mic, room, call } = state;
  const [said, setSaid] = useState("");
  if (!state.enabled) return null;
  const used = voiceWeekUsed(usage && state.liveLeft !== null ? { leftSeconds: state.liveLeft } : usage);
  const left = usage ? voiceLeftLine(state.liveLeft ?? usage.leftSeconds) ?? "Less than a minute left this week" : null;
  const error = roomErrorLine(room.error);

  const say = async (event: FormEvent) => {
    event.preventDefault();
    if (await room.say(said)) setSaid("");
  };

  return (
    <div className="desk-voice" aria-label="Call with Maya">
      <AudioHost attach={state.audioHost} />
      {screen === "idle" && <>
        {state.startError && <p className="desk-error" role="alert">{state.startError}</p>}
        {used && usage ? <p className="desk-bubble" role="status">{voiceWeekUsedLine(usage)}</p>
          : <button type="button" className="desk-call" disabled={!state.picked} onClick={() => void state.open(beforeOpen)}><Icon name="phone" />Call Maya</button>}
      </>}

      {screen === "mic" && <>
        <div className="desk-mic-row">
          <span className={`desk-dot is-${mic.state === "working" ? "ok" : mic.state === "blocked" || mic.state === "none" || mic.state === "failed" ? "bad" : "idle"}`} aria-hidden="true" />
          <p role="status">{MIC_LINE[mic.state]}</p>
        </div>
        {mic.state === "working" && <MicMeter className="desk-meter" attach={mic.meter} />}
        <button type="button" className="desk-call" disabled={mic.state !== "working"} onClick={() => void state.begin()}><Icon name="phone" />Start the call</button>
        <div className="desk-voice-row">
          <button type="button" className="desk-chat-end" disabled={mic.state === "asking"} onClick={state.recheck}>Check again</button>
          <button type="button" className="desk-chat-end" onClick={state.closeMic}>Not now</button>
        </div>
      </>}

      {(screen === "starting" || screen === "connecting" || screen === "joining") && <>
        <p className="desk-event" role="status">{screen === "starting" ? "Starting the call…" : screen === "connecting" ? "Connecting…" : "Maya is joining…"}</p>
        <button type="button" className="desk-chat-end" onClick={() => void state.stop()}>Stop the call</button>
      </>}

      {screen === "live" && <>
        <div className="desk-live-row">
          <span className="desk-live-chip">On the call <span className="desk-mono">{clock(room.seconds)}</span></span>
          {room.reconnectSlow ? <span className="desk-maya-state" role="status">Connecting again…</span>
            : room.maya && <span className={`desk-maya-state is-${room.maya}`} role="status">{MAYA_TEXT[room.maya]}</span>}
        </div>
        {left && <p className="desk-event">{left}</p>}
        {room.fakeSpeech && (
          <form className="desk-compose" onSubmit={say}>
            <input type="text" value={said} onChange={(e) => setSaid(e.target.value)} maxLength={500} disabled={room.sending}
              placeholder="Test speech: type what you say" aria-label="Test speech: type what you say" />
            <button type="submit" disabled={room.sending || !said.trim()} aria-label="Send"><Icon name="send" size={20} /></button>
          </form>
        )}
        <button type="button" className="desk-hang" onClick={state.hangUp}>Hang up</button>
      </>}

      {screen === "ending" && <p className="desk-event" role="status">Hanging up…</p>}

      {screen === "retry" && <>
        {error && <p className="desk-error" role="alert">{error}</p>}
        <button type="button" className="desk-call" onClick={state.tryAgain}><Icon name="phone" />Try again</button>
        <button type="button" className="desk-chat-end" onClick={() => void state.stop()}>Stop the call</button>
      </>}

      {screen === "after" && <>
        <p className="desk-bubble" role="status">{afterCallLine(call)}</p>
        {usage && <p className="desk-event">{used ? voiceWeekUsedLine(usage) : left}</p>}
        <button type="button" className="desk-pick" onClick={state.done}><Icon name="page" />Back to my page</button>
      </>}
    </div>
  );
}
