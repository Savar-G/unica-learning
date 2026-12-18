"use client";
import { recordActivity } from "@/lib/customer-activity-client";
import { useRef, useState, useEffect, useCallback, useMemo, type FormEvent } from "react";
import { growInkLog, historyFromLog, inkLog, readInkEvent, type BoardHistory, type InkEvent } from "@/lib/board-history";
import { chatBoardFates, type ScreenFateReport } from "@/lib/board-fate";
import { chatCapLine, chatSpendLine, type ChatUsage, type ChatView, type ChatReply } from "@/lib/maya-chat";
import { CHAT_STREAM_TYPE, isChatStream, readChatStream } from "@/lib/maya-chat-stream";
import type { Batch } from "@/lib/board";
import { OurBoard } from "@/components/our-board";
import { Icon } from "@/components/desk-icons";

const ERROR = "Your message could not be sent. Try again in a moment.";
class ChatRefusal extends Error {}
const STREAM_LIMIT_MS = 125_000;
const BOARD_SAVE_MS = 1500;
// External (Fetch API): keepalive requests enforce a ~64 KiB total payload budget across pending unload requests.
const KEEPALIVE_MAX = 60_000;
const FINAL_TRIES = 3;
const BOARD_TRY_MS = 5000;
const EVENTS_PER_REQUEST = 200;
const BYTES_PER_REQUEST = 250_000;
const PART_GAP_MS = 1100;
const BUSY_TRIES = 5;
const OUTBOX_ROOT = "unica-chat-ink:";

type Ink = { log: (InkEvent | null)[]; acked: number; child: string | null };
type Sent = "sent" | "again" | "final" | "busy" | "retry";

function nextPart(ink: Ink): InkEvent[] | null {
  const part: InkEvent[] = [];
  let bytes = 0;
  for (let i = ink.acked; i < ink.log.length && part.length < EVENTS_PER_REQUEST; i++) {
    const e = ink.log[i];
    if (e === null) return null;
    bytes += new TextEncoder().encode(JSON.stringify(e)).length + 1;
    if (part.length > 0 && bytes > BYTES_PER_REQUEST) break;
    part.push(e);
  }
  return part.length > 0 ? part : null;
}

async function sendInk(id: string, ink: Ink): Promise<Sent> {
  const from = ink.acked + 1;
  const events = nextPart(ink);
  if (!events) return "retry";
  const body = JSON.stringify({ id, from, events });
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), BOARD_TRY_MS);
  try {
    const res = await fetch("/api/desk/chat/board", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: body.length < KEEPALIVE_MAX, signal: stop.signal });
    if (res.status === 410) return "final";
    if (res.status === 429) return "busy";
    const answer = (await res.json().catch(() => null)) as { held?: unknown; error?: unknown } | null;
    if (res.status === 404 && answer?.error === "not_found") return "final";
    const held = Number.isInteger(answer?.held) ? (answer!.held as number) : null;
    if (res.ok && held !== null && held >= ink.acked) {
      ink.acked = Math.min(held, ink.log.length);
      return "sent";
    }
    if (res.status === 409 && held !== null && held < ink.acked && ink.log.slice(held, ink.acked).every((e) => e !== null)) {
      ink.acked = held;
      return "again";
    }
    return "retry";
  } catch {
    return "retry";
  } finally {
    clearTimeout(timer);
  }
}

const storage = {
  keys: (): string[] => { try { return Object.keys(window.localStorage).filter((k) => k.startsWith(OUTBOX_ROOT)); } catch { return []; } },
  read: (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } },
  write: (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { } },
  remove: (key: string) => { try { window.localStorage.removeItem(key); } catch { } },
};

function readOutbox(raw: string, child: string): Ink | "sibling" | null {
  try {
    const box = JSON.parse(raw) as { acked?: unknown; events?: unknown; child?: unknown };
    if (typeof box.child === "string" && box.child !== child) return "sibling";
    const events = Array.isArray(box.events) ? box.events.map(readInkEvent) : null;
    if (!Number.isInteger(box.acked) || (box.acked as number) < 0 || !events || events.some((e) => e === null)) return null;
    return { log: [...Array<null>(box.acked as number).fill(null), ...events], acked: box.acked as number, child: typeof box.child === "string" ? box.child : null };
  } catch {
    return null;
  }
}

function useInkSaver(child: string) {
  const generation = useRef(0);
  const chats = useRef(new Map<string, Ink>());
  const queues = useRef(new Map<string, Promise<boolean>>());
  // External (Fetch API): keepalive requests enforce a ~64 KiB total payload budget across pending unload requests.
  const visit = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const keep = useCallback((id: string, ink: Ink) => {
    const key = `${OUTBOX_ROOT}${id}`;
    if (ink.acked >= ink.log.length) storage.remove(key);
    else storage.write(key, JSON.stringify({ acked: ink.acked, events: ink.log.slice(ink.acked), ...(ink.child ? { child: ink.child } : {}) }));
  }, []);
  const flush = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    const mine = generation.current;
    const stopped = () => generation.current !== mine;
    const run = (queues.current.get(id) ?? Promise.resolve(true)).then(async () => {
      const ink = chats.current.get(id);
      if (!ink || stopped()) return !ink;
      let busy = 0;
      while (ink.acked < ink.log.length) {
        const tried: Ink = { ...ink };
        const sent = await sendInk(id, tried);
        if (stopped()) return false;
        ink.acked = tried.acked;
        if (sent === "final") {
          chats.current.delete(id);
          storage.remove(`${OUTBOX_ROOT}${id}`);
          return true;
        }
        keep(id, ink);
        if (sent === "retry" || (sent === "busy" && ++busy > BUSY_TRIES)) return false;
        if (sent === "sent") busy = 0;
        if ((sent === "busy" || sent === "sent") && ink.acked < ink.log.length) await new Promise((resolve) => setTimeout(resolve, PART_GAP_MS));
        if (stopped()) return false;
      }
      return true;
    });
    queues.current.set(id, run);
    return run;
  }, [keep]);
  const finish = useCallback(async (id: string) => {
    const mine = generation.current;
    for (let i = 0; i < FINAL_TRIES && generation.current === mine; i++) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (i - 1)));
      if (generation.current !== mine) break;
      if (await flush(id)) return true;
    }
    return false;
  }, [flush]);
  const save = useCallback((id: string, history: BoardHistory) => {
    visit.current.add(id);
    const ink = chats.current.get(id) ?? { log: [], acked: 0, child };
    ink.child = child;
    ink.log = growInkLog(ink.log, inkLog(history));
    ink.acked = Math.min(ink.acked, ink.log.length);
    chats.current.set(id, ink);
    keep(id, ink);
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => void flush(id), BOARD_SAVE_MS));
  }, [child, flush, keep]);
  const restore = useCallback((id: string, held: InkEvent[]): InkEvent[] => {
    visit.current.add(id);
    const ink = chats.current.get(id) ?? { log: [], acked: 0, child };
    ink.child = child;
    const device = ink.log.map((e, i) => e ?? held[i] ?? null).filter((e): e is InkEvent => e !== null);
    const log = growInkLog(held, device);
    ink.acked = log === device ? Math.max(ink.acked, held.length) : held.length;
    ink.log = log;
    chats.current.set(id, ink);
    keep(id, ink);
    return log;
  }, [child, keep]);
  useEffect(() => {
    const waiting: string[] = [];
    for (const key of storage.keys()) {
      const raw = storage.read(key);
      const box = raw ? readOutbox(raw, child) : null;
      if (box === "sibling") continue;
      if (!box) {
        storage.remove(key);
        continue;
      }
      const id = key.slice(OUTBOX_ROOT.length);
      if (!chats.current.has(id)) chats.current.set(id, box);
      waiting.push(id);
    }
    let left = true;
    void (async () => {
      for (const id of waiting) {
        if (!left) return;
        await flush(id);
      }
    })();
    const gone = () => { for (const id of visit.current) void flush(id); };
    window.addEventListener("pagehide", gone);
    const pending = timers.current;
    const chatsNow = chats.current, queuesNow = queues.current, visitNow = visit.current, desks = generation;
    return () => {
      left = false;
      desks.current++;
      window.removeEventListener("pagehide", gone);
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      chatsNow.clear();
      queuesNow.clear();
      visitNow.clear();
    };
  }, [child, flush]);
  return { save, flush, finish, restore };
}

export function useDeskChat(initial: ChatUsage | null, at: { book: string; page: number; question: number | null }, child: string) {
  const [usage, setUsage] = useState(initial);
  const [chat, setChat] = useState<ChatView | null>(null);
  const [ownerKey, setOwnerKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startId = useRef<string | null>(null);
  const pending = useRef<{ id: string; messageId: string; revision: number; text: string } | null>(null);
  const epoch = useRef(0);
  const requestBusy = useRef(false);
  const referenceStart = useRef<{ id: string; text: string } | null>(null);
  const key = `unica-chat:${at.book}:${at.page}:${at.question}`;
  const [uncertain, setUncertain] = useState(false);
  const [live, setLive] = useState<{ id: string; child: string; parts: string[]; batches: Batch[] } | null>(null);
  const [callInk, setCallInk] = useState<{ id: string; log: InkEvent[] | "loading" } | null>(null);
  const board = useInkSaver(child);
  const fates = useRef<{ id: string; fates: ScreenFateReport[] } | null>(null);
  const fatesFor = useCallback((id: string) => (fates.current?.id === id && fates.current.fates.length ? { fates: fates.current.fates } : {}), []);
  const saveBoard = useCallback((id: string, history: BoardHistory) => {
    fates.current = { id, fates: chatBoardFates(history) };
    board.save(id, history);
  }, [board]);
  const request = useCallback(async (action: { type: string; [field: string]: unknown }, generation = epoch.current) => {
    if (generation !== epoch.current) return null;
    const streams = action.type === "child";
    const stop = new AbortController();
    const timer = streams ? setTimeout(() => stop.abort(), STREAM_LIMIT_MS) : undefined;
    let answer: ChatReply;
    let res: Response;
    try {
      res = await fetch("/api/desk/chat", { method: "POST", headers: { "Content-Type": "application/json", ...(streams ? { Accept: `${CHAT_STREAM_TYPE}, application/json` } : {}) }, body: JSON.stringify(action), ...(streams ? { signal: stop.signal } : {}) });
      answer = streams && res.ok && res.body && isChatStream(res)
        ? await readChatStream(res.body, (index, text, board) => {
          if (generation !== epoch.current) return;
          setLive((now) => {
            const same = now && now.id === action.id;
            const parts = same ? [...now.parts] : [];
            parts[index] = text;
            const batches = same ? [...now.batches] : [];
            for (const b of board) if (!batches.some((x) => x.transactionId === b.transactionId)) batches.push(b);
            return { id: String(action.id), child: String(action.text ?? ""), parts, batches };
          });
        })
        : await res.json() as ChatReply;
    } catch (failure) {
      if (generation === epoch.current) setLive(null);
      throw failure;
    } finally { clearTimeout(timer); }
    if (generation !== epoch.current) return null;
    setLive(null);
    if (!res.ok || !answer.usage) throw Error(ERROR);
    setUsage(answer.usage);
    setChat(answer.chat);
    if (action.type === "child") {
      if (answer.admission === "refused" || !answer.error) {
        pending.current = null;
        setUncertain(false);
      } else setUncertain(true);
    }
    if (answer.error && !["cap", "week_used", "paused"].includes(answer.error)) throw new ChatRefusal(answer.errorLine ?? ERROR);
    setError(null);
    return answer;
  }, []);
  const refresh = useCallback(async (generation = epoch.current) => {
    if (requestBusy.current) return false;
    const id = chat?.id ?? startId.current;
    if (!id) return false;
    requestBusy.current = true;
    try {
      const turn = pending.current;
      await request(turn ? { type: "child", ...turn, ...fatesFor(turn.id) } : { type: "read", id }, generation);
      return true;
    } catch {
      if (generation === epoch.current) setError(ERROR);
      return false;
    } finally { requestBusy.current = false; }
  }, [chat?.id, request, fatesFor]);
  useEffect(() => {
    epoch.current++;
    const generation = epoch.current;
    let id: string | null = null;
    try { id = sessionStorage.getItem(key); } catch { }
    queueMicrotask(() => {
      if (generation !== epoch.current) return;
      setChat(null); setError(null); setBusy(false); setUncertain(false); setOwnerKey(key); setLive(null);
      pending.current = null; startId.current = id; referenceStart.current = null;
      if (initial && id) {
        const chatId = id;
        void request({ type: "read", id: chatId }, generation).catch(() => { if (generation === epoch.current) setError(ERROR); });
        setCallInk({ id: chatId, log: "loading" });
        const readInk = async (wait: number): Promise<void> => {
          try {
            const res = await fetch(`/api/desk/chat/board?id=${chatId}`);
            const answer = (await res.json().catch(() => null)) as { events?: unknown; error?: unknown } | null;
            if (generation !== epoch.current) return;
            const log = res.ok && Array.isArray(answer?.events) ? answer.events.map(readInkEvent) : null;
            if (log && log.every((e) => e !== null)) {
              setCallInk({ id: chatId, log: board.restore(chatId, log as InkEvent[]) });
              return;
            }
            if (res.status === 404 || (res.status === 403 && answer?.error === "not_this_desk")) { setCallInk({ id: chatId, log: [] }); return; }
          } catch { }
          if (generation !== epoch.current) return;
          await new Promise((resolve) => setTimeout(resolve, wait));
          if (generation === epoch.current) await readInk(Math.min(30_000, wait * 2));
        };
        void readInk(3000);
      }
    });
    return () => { epoch.current = generation + 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, request]);
  useEffect(() => {
    if (!usage) return;
    const timer = setTimeout(() => window.location.reload(), Math.max(1000, usage.resetsAt - Date.now() + 1000));
    return () => clearTimeout(timer);
  }, [usage]);
  useEffect(() => {
    if (!chat?.pending && !uncertain) return;
    const generation = epoch.current;
    let stopped = false, failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped || generation !== epoch.current) return;
      const ok = await refresh(generation);
      if (stopped || generation !== epoch.current) return;
      failures = ok ? 0 : failures + 1;
      timer = setTimeout(() => void poll(), Math.min(30_000, 3000 * 2 ** Math.min(failures, 4)));
    };
    timer = setTimeout(() => void poll(), 3000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [chat?.pending, uncertain, refresh]);
  const act = async (type: "start" | "child" | "end", text?: string): Promise<boolean> => {
    if (requestBusy.current || (type === "start" && !text?.trim() && at.question === null && !chat?.question)) return false;
    requestBusy.current = true;
    setBusy(true); setError(null);
    const generation = epoch.current;
    try {
      if (type === "start") {
        recordActivity("maya_chat_attempt", "desk", child, at.book);
        const reference = text?.trim();
        if (reference && chat && !chat.ended) {
          await board.finish(chat.id);
          const ended = await request({ type: "end", id: chat.id, revision: chat.revision }, generation);
          if (!ended?.chat?.ended) return false;
        }
        if (reference && referenceStart.current?.text !== reference) referenceStart.current = { id: crypto.randomUUID(), text: reference };
        const id = reference ? referenceStart.current!.id : (chat?.ended ? null : startId.current) ?? crypto.randomUUID();
        startId.current = id;
        try { sessionStorage.setItem(key, id); } catch { }
        await request(reference ? { type, id, workbookId: at.book, reference }
          : { type, id, question: chat?.question ?? { source: "workbook", workbookId: at.book, page: at.page, question: at.question } }, generation);
        referenceStart.current = null;
      } else if (chat) {
        if (type === "child") {
          pending.current ??= { id: chat.id, messageId: crypto.randomUUID(), revision: chat.revision, text: text ?? "" };
          await request({ type, ...pending.current, ...fatesFor(pending.current.id) }, generation);
        } else {
          await board.finish(chat.id);
          await request({ type, id: chat.id, revision: chat.revision }, generation);
        }
      }
      return true;
    } catch (failure) {
      if (generation === epoch.current) {
        setError(failure instanceof ChatRefusal ? failure.message : ERROR);
        if (pending.current) setUncertain(true);
      }
      return false;
    } finally { requestBusy.current = false; if (generation === epoch.current) setBusy(false); }
  };
  const shown = useMemo(() => {
    if (!chat || !live || live.id !== chat.id) return chat;
    const second = chat.transcript.at(-1)?.second ?? 0;
    const said = live.parts.filter((p) => typeof p === "string").join(" ");
    const batches = [...chat.batches, ...live.batches.filter((b) => !chat.batches.some((x) => x.transactionId === b.transactionId))];
    return { ...chat, batches, transcript: [...chat.transcript, { speaker: "child" as const, text: live.child, second }, ...(said ? [{ speaker: "maya" as const, text: said, second }] : [])] };
  }, [chat, live]);
  return { usage, chat: ownerKey === key ? shown : null, busy, error, act, retry: refresh, uncertain, saveBoard, callInk };
}
export type DeskChatState = ReturnType<typeof useDeskChat>;

export function ChatControls({ state, picked, held = false }: { state: DeskChatState; picked: boolean; held?: boolean }) {
  const [text, setText] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    const selecting = !state.chat || state.chat.ended || /^\s*page\b/i.test(text);
    if (await state.act(selecting ? "start" : "child", text)) setText("");
  };
  if (state.usage?.left === 0) return <p className="desk-bubble" role="status">{chatCapLine()}</p>;
  const stopped = chatSpendLine(state.usage);
  if (stopped && (!state.chat || state.chat.ended)) return <p className="desk-bubble" role="status">{stopped}</p>;
  const closed = !state.usage?.left;
  const selecting = !state.chat || state.chat.ended;
  return <>
    {state.chat?.pending && <p className="desk-event" role="status">Maya is working on your message…</p>}
    {state.error && <><p className="desk-error" role="alert">{state.error}</p><button type="button" className="desk-chat-end" onClick={() => void state.retry()}>Try again</button></>}
    {!state.chat || state.chat.ended ? !held && <button className="desk-pick" type="button" disabled={!picked || state.busy || !state.usage?.left}
      onClick={() => void state.act("start")}>{state.busy ? "Opening chat…" : state.chat?.ended ? "Chat again" : "Chat with Maya"}</button>
      : <button className="desk-chat-end" type="button" disabled={state.busy || state.uncertain || state.chat?.pending} onClick={() => void state.act("end")}>End chat</button>}
    <form className="desk-compose" onSubmit={submit}>
      <input type="text" value={text} onChange={(e) => setText(e.target.value)} maxLength={selecting ? 100 : 500} disabled={state.busy || state.uncertain || state.chat?.pending || !!closed}
        placeholder={selecting ? "Page 4, number 3" : "Write to Maya"} aria-label={selecting ? "Page and question number" : "Write to Maya"} />
      <button type="submit" disabled={state.busy || state.uncertain || state.chat?.pending || !!closed || !text.trim()} aria-label="Send"><Icon name="send" size={20} /></button>
    </form>
  </>;
}

export function ChatBoard({ chat, still, carry, restore, onBoard }: {
  chat: ChatView;
  still: boolean;
  carry?: { book: string; page: number; question: number | null };
  restore?: InkEvent[] | "loading" | null;
  onBoard?: (history: BoardHistory) => void;
}) {
  const restored = useMemo(() => (Array.isArray(restore) && restore.length > 0 ? historyFromLog(restore, chat.batches) : null), [restore, chat.batches]);
  if (restore === "loading") {
    return <section className="desk-board" id="chat-board" aria-labelledby="desk-board-title" aria-busy="true">
      <header><h2 id="desk-board-title">Our board</h2></header>
      <p className="desk-caption" role="status">Getting our board back…</p>
    </section>;
  }
  return <OurBoard
    key={chat.id}
    question={null}
    at={{ book: "chat", page: 0, question: null }}
    chat={{ id: chat.id, batches: chat.batches, carry }}
    onChange={onBoard}
    restore={restored}
    still={still}
    label="Maya's drawing for your question"
    caption="Follow each step. Then write on your paper."
  />;
}
