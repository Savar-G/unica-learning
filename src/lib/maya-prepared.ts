import { codeStance, codeVerdicts, type Session } from "@/lib/maya";
import { confirmNote, type MayaModel, type ModelInput, type TurnBrief } from "@/lib/maya-model";
import type { SpendHandle, SpendSeam } from "@/lib/maya-spend-seam";

export interface PrepareHypothesis {
  text: string;
  reason: "interim" | "expected";
}

export const MAX_PREPARES_PER_TURN = 3;

export const PREPARE_LIMIT_MS = 6_000;
export const PREPARE_STOP_GRACE_MS = 1_000;

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const FILLER = new Set(["um", "umm", "uh", "uhh", "er", "erm", "hmm", "hm", "mm", "ah"]);

export function normalizeTurn(text: string): string {
  const words = text.toLowerCase().replace(/[’]/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1").trim().replace(/[.!]+$/g, "").split(/\s+/).filter((w) => w !== "" && !FILLER.has(w));
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const unit = UNITS.indexOf(w);
    const ten = TENS.indexOf(w);
    if (ten >= 2) {
      const next = UNITS.indexOf(words[i + 1] ?? "");
      if (next >= 1 && next <= 9) { out.push(String(ten * 10 + next)); i++; } else out.push(String(ten * 10));
    } else if (unit >= 0) out.push(String(unit));
    else out.push(w);
  }
  return out.join(" ");
}

export function preparedKey(session: Session, brief: TurnBrief): string {
  const transcript = brief.childTurn !== null && brief.transcript.at(-1)?.speaker === "child" ? brief.transcript.slice(0, -1) : brief.transcript;
  return JSON.stringify({ ...brief, childTurn: null, transcript,
    turns: session.turns.length, verdicts: codeVerdicts(session), stance: codeStance(session),
  });
}

export function preparedKeys(session: Session, brief: TurnBrief): string[] {
  const key = preparedKey(session, brief);
  if (!brief.acts.includes("confirm") || brief.acts.every((a) => a === "confirm")) return [key];
  const owed = confirmNote(session);
  const at = owed === null ? -1 : brief.notes.indexOf(owed);
  const notes = at === -1 ? brief.notes : [...brief.notes.slice(0, at), ...brief.notes.slice(at + 1)];
  return [key, preparedKey(session, { ...brief, acts: brief.acts.filter((a) => a !== "confirm"), notes })];
}

const HARMLESS = new Set(["so", "then", "the", "a", "an", "it", "it's", "that", "that's"]);
const SAME_WORD: Record<string, string> = { equals: "is", equal: "is", "=": "is", "+": "plus", "−": "minus", "–": "minus" };

function sameTurnWords(text: string): string {
  const spaced = text
    .replace(/(\d)\s*[−–]\s*(?=\d)/g, "$1 − ")
    .replace(/(\d) - (?=\d)/g, "$1 minus ")
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(one|two|three|four|five|six|seven|eight|nine)\b/gi, "$1 $2")
    .replace(/,(?=\s|$)/g, "")
    .replace(/\.(?=\s)/g, "");
  return normalizeTurn(spaced).split(" ").map((w) => SAME_WORD[w] ?? w).filter((w) => w !== "" && !HARMLESS.has(w)).join(" ");
}

export function sameTurn(interim: string, final: string): boolean {
  const a = sameTurnWords(interim);
  return /\d/.test(a) && a === sameTurnWords(final);
}

export const DIAGNOSTIC_ID = /^\S{1,128}$/;

export interface PrepareRecord {
  kind: PrepareHypothesis["reason"];
  leadMs: number;
  status: "used" | "discarded";
  reason?: "key" | "text" | "not_plain" | "stale" | "ended";
  usd?: number;
  estimated?: true;
  diagnosticHandleId?: string;
}

export interface PreparedReply {
  readonly key: string;
  readonly hypotheses: (PrepareHypothesis & { at: number })[];
  readonly startedAt: number;
  available(): boolean;
  use(onText: ((soFar: string) => void) | undefined, signal: AbortSignal): Promise<unknown>;
  cost(): { usd: number; estimated?: true } | null;
  readonly diagnosticHandleId?: string;
}

interface Entry extends PreparedReply {
  discard(): void;
}

export function preparedReplies(model: MayaModel, spend: SpendSeam, clock: () => number, modelFor?: (handle: SpendHandle) => MayaModel | null, idOf?: (handle: SpendHandle) => string) {
  let open = new Map<string, Entry>();
  return {
    get: (key: string): PreparedReply | undefined => open.get(key),
    share(key: string, hypothesis: PrepareHypothesis) {
      const entry = open.get(key);
      if (!entry) return;
      const old = entry.hypotheses.findIndex((h) => h.reason === hypothesis.reason);
      if (old >= 0) entry.hypotheses[old] = { ...hypothesis, at: clock() };
      else entry.hypotheses.push({ ...hypothesis, at: clock() });
    },
    start(key: string, brief: TurnBrief, hypothesis: PrepareHypothesis, handle: SpendHandle): boolean {
      let diagnosticHandleId: string | undefined;
      try { const id = idOf?.(handle); if (typeof id === "string" && DIAGNOSTIC_ID.test(id)) diagnosticHandleId = id; } catch { }
      let asked: MayaModel | null;
      try { asked = modelFor ? modelFor(handle) : model; }
      catch { spend.giveBack(handle); return false; }
      if (!asked || asked.output !== 3) { spend.giveBack(handle); return false; }
      const controller = new AbortController();
      let soFar = "";
      let listener: ((text: string) => void) | undefined;
      let reported: { usd: number; estimated?: true } | null = null;
      let settled = false;
      let used = false;
      let expired = false;
      let decision: boolean | null = null;
      let done = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const settle = () => {
        if (settled || decision === null || !done) return;
        settled = true;
        spend.settle(handle, reported?.usd ?? null, { used: decision });
      };
      let end: (value: { proposal: unknown } | { error: unknown }) => void;
      const result = new Promise<{ proposal: unknown } | { error: unknown }>((resolve) => { end = resolve; });
      const finish = (got: { proposal: unknown } | { error: unknown }) => {
        clearTimeout(timer);
        clearTimeout(grace);
        done = true;
        settle();
        end(got);
      };
      const entry: Entry = {
        key, hypotheses: [{ ...hypothesis, at: clock() }], startedAt: clock(), ...(diagnosticHandleId !== undefined ? { diagnosticHandleId } : {}),
        available: () => !used && !expired && decision === null,
        use(onText, signal) {
          if (!entry.available() || signal.aborted) {
            entry.discard();
            return Promise.reject(new Error("prepared reply is unavailable"));
          }
          used = true;
          decision = true;
          settle();
          listener = onText;
          if (soFar) listener?.(soFar);
          return new Promise((resolve, reject) => {
            const stop = () => { listener = undefined; reject(new Error("prepared reply was stopped")); };
            signal.addEventListener("abort", stop, { once: true });
            void result.then((got) => {
              listener = undefined;
              signal.removeEventListener("abort", stop);
              if ("proposal" in got) resolve(got.proposal);
              else reject(got.error);
            });
          });
        },
        cost: () => settled ? reported : null,
        discard() { decision ??= false; listener = undefined; settle(); },
      };
      const timer = setTimeout(() => {
        const error = new Error("prepared request timed out");
        expired = true;
        listener = undefined;
        controller.abort();
        end({ error });
        grace = setTimeout(() => finish({ error }), PREPARE_STOP_GRACE_MS);
      }, PREPARE_LIMIT_MS);
      open.set(key, entry);
      try {
        void Promise.resolve(asked.propose(brief as unknown as ModelInput, controller.signal,
          (text) => { if (!expired) { soFar = text; listener?.(text); } },
          (usd, estimated) => { if (!settled && Number.isFinite(usd) && usd >= 0) reported = { usd, ...(estimated ? { estimated } : {}) }; }))
          .then((proposal) => finish({ proposal }), (error: unknown) => finish({ error }));
      } catch (error) { finish({ error }); }
      return true;
    },
    takeAll(): Map<string, PreparedReply> { const taken = open; open = new Map(); return taken; },
    used(reply: PreparedReply, finalAt: number): PrepareRecord {
      return { kind: reply.hypotheses[0].reason, leadMs: Math.max(0, finalAt - reply.startedAt), status: "used", ...(reply.diagnosticHandleId !== undefined ? { diagnosticHandleId: reply.diagnosticHandleId } : {}) };
    },
    discard(reply: PreparedReply, reason: NonNullable<PrepareRecord["reason"]>, at: number): PrepareRecord {
      const entry = reply as Entry;
      if (open.get(entry.key) === entry) open.delete(entry.key);
      entry.discard();
      return { kind: entry.hypotheses[0].reason, leadMs: Math.max(0, at - entry.startedAt), status: "discarded", reason, ...(entry.diagnosticHandleId !== undefined ? { diagnosticHandleId: entry.diagnosticHandleId } : {}) };
    },
  };
}
