import { SCOPE_REASONS } from "@/lib/maya/scope";
import { createHash } from "node:crypto";
import { ACK_PHRASES } from "@/lib/maya-voice-ack";
import { ACTS, READ_REASONS, sentencesOf, SAFETY_GUIDANCE, ASSISTANCE, heldSentences, INTERRUPTS, isHelloLine, MAIN_STATES, NEVER_SAY_IDS, PATIENT_LINES, PHRASES, type Act, type Outcome, type RefusalCode, type SessionState, type BoardRead, type TalkCheck } from "@/lib/maya";

export interface TraceRefusal {
  code: RefusalCode | "board_refused";
  reason: string;
  allowed: Act[];
  say?: string;
}

export const TRACE_VERSION = 15;
export const TRACE_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
export const PRE_D314_HELD = "Hi, I'm Maya, an AI. Want to pick another question on this page?";
export const TRACE_KIND = "maya-trace";

export const OBLIGATION_KINDS = ["start_pending", "safety_due", "opening_due", "repair_due", "child_turn_pending", "content_problem"] as const;
export interface TraceObligation {
  id: number;
  kind: (typeof OBLIGATION_KINDS)[number];
  at: number;
  text?: string;
  uncertain?: boolean;
  alternatives?: string[];
  severity?: "concern" | "immediate";
  status: "pending" | "served" | "dropped";
  servedBy?: number;
  reason?: string;
}

export type AttemptSource = "model" | "repair" | "fallback" | "controller";

export const ERROR_MESSAGES = {
  http_401: "The model service refused the key.",
  http_403: "The model service refused access.",
  http_408: "The model service timed out the request.",
  http_429: "The model service is busy: too many requests.",
  http_4xx: "The model service refused the request.",
  http_5xx: "The model service failed.",
  timeout: "The model did not answer in time.",
  network: "The model service could not be reached.",
  bad_json: "The model's answer was not JSON.",
  schema_invalid: "The model service refused the answer format.",
  refused_by_provider: "The model refused to answer.",
  cut_off: "The model's answer was cut off.",
  no_output: "The model gave no answer.",
  local: "A local step failed (see the error output of the run).",
  unknown: "The model call failed.",
} as const;
export type ErrorCode = keyof typeof ERROR_MESSAGES;
export const ERROR_CODES = Object.keys(ERROR_MESSAGES) as ErrorCode[];

export interface TraceError {
  code: ErrorCode;
  message: string;
  status?: number;
}

const traceError = (code: ErrorCode, status?: number): TraceError => ({ code, message: ERROR_MESSAGES[code], ...(status !== undefined ? { status } : {}) });

export function classifyError(e: unknown, where: "model" | "local"): TraceError {
  if (where === "local") return traceError("local");
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const http = /OpenRouter answered ([45]\d\d)\b/.exec(text) ?? /OpenRouter error ([45]\d\d)\b/.exec(text);
  if (http) {
    const status = Number(http[1]);
    if (status === 401) return traceError("http_401", status);
    if (status === 403) return traceError("http_403", status);
    if (status === 408) return traceError("http_408", status);
    if (status === 429) return traceError("http_429", status);
    if (status === 400 && /schema|response_format|structured/i.test(text)) return traceError("schema_invalid", status);
    if (status >= 400 && status < 500) return traceError("http_4xx", status);
    if (status >= 500 && status < 600) return traceError("http_5xx", status);
    return traceError("unknown");
  }
  if (/time is up|did not answer in time|timed? ?out|aborted/i.test(text)) return traceError("timeout");
  if (/could not be reached|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(text)) return traceError("network");
  if (/not valid JSON|is not JSON|not JSON/i.test(text)) return traceError("bad_json");
  if (/model refused/i.test(text)) return traceError("refused_by_provider");
  if (/model stopped/i.test(text)) return traceError("cut_off");
  if (/no output|no choices/i.test(text)) return traceError("no_output");
  return traceError("unknown");
}

const STATUS_OF: Partial<Record<ErrorCode, (n: number) => boolean>> = {
  http_401: (n) => n === 401, http_403: (n) => n === 403, http_408: (n) => n === 408, http_429: (n) => n === 429,
  http_4xx: (n) => n >= 400 && n < 500 && ![401, 403, 408, 429].includes(n), http_5xx: (n) => n >= 500 && n < 600, schema_invalid: (n) => n === 400,
};

export interface TraceAttempt {
  source: AttemptSource;
  proposal: unknown;
  refusal: TraceRefusal | null;
  error?: TraceError;
  ms?: number;
  talk?: TraceTalk[];
  reviewMs?: number;
  math?: TraceMath[];
  firstSayMs?: number;
  gateDisagrees?: true;
  dropped?: { text: string; reason: string }[];
  fenced?: true;
  filler?: string;
  boardReads?: BoardRead[];
  drawMode?: "derive";
}

export type TraceTalk = TalkCheck;

export interface TraceMath {
  sentence: string;
  verdict: "true" | "false" | "unsure";
  reason: string;
  retried?: true;
  line?: number;
  corrects?: string[];
}

export interface TraceOutput {
  act: Act;
  say: string[];
  board: string[];
}

export type TraceTurn =
  | { kind: "start"; at: number }
  | { kind: "child"; at: number; text: string; uncertain?: boolean }
  | { kind: "tick"; at: number }
  | { kind: "writing"; at: number; status: "started" | "done" }
  | {
      kind: "maya";
      at: number;
      state: SessionState;
      stateAfter: SessionState;
      finalMisses?: number;
      attempts: TraceAttempt[];
      output: TraceOutput | null;
    }
  | { kind: "technical"; at: number; detail: string; error?: TraceError }
  | { kind: "hang_up"; at: number }
  | { kind: "partial"; at: number; text: string; cancelled: true }
  | { kind: "maya_said"; at: number; text: string; cancelled: boolean }
  | { kind: "content_problem"; at: number; detail: string; cancelled: boolean };

export interface TraceBoardBatch {
  at: number;
  turn: number;
  transactionId: string;
  commands: readonly unknown[];
  fate?: "shown" | "skipped" | "cancelled";
  sentence?: number;
  after?: string[];
}

export interface TraceBoardFates {
  shown: number;
  skipped: number;
  cancelled: number;
  unreported: number;
}

export function boardFateCounts(board: readonly TraceBoardBatch[]): TraceBoardFates {
  const n = (fate: TraceBoardBatch["fate"]) => board.filter((b) => b.fate === fate).length;
  return { shown: n("shown"), skipped: n("skipped"), cancelled: n("cancelled"), unreported: n(undefined) };
}

export interface MayaTrace {
  live?: import("@/lib/maya-live-report").LiveReport;
  preparations?: import("@/lib/maya-prepared").PrepareRecord[];
  kind: typeof TRACE_KIND;
  version: (typeof TRACE_VERSIONS)[number];
  callId: string;
  runner: "text" | "livekit-text" | "voice";
  startedAt: string | null;
  endedAt: string | null;
  model: { id: string; promptVersion: string };
  versions: { proposal: number; lines: number; session: number };
  question: { id: string | null; ref: unknown; text: string | null; hash: string };
  freeTalk: boolean;
  reviewer?: { id: string; promptVersion: string } | null;
  mathReviewer?: { id: string; promptVersion: string; retryId?: string } | null;
  scopeRefusals?: import("@/lib/maya").ScopeRefusal[];
  turns: TraceTurn[];
  obligations?: TraceObligation[];
  board: TraceBoardBatch[];
  outcome: Outcome | null;
  counts: TraceCounts;
}

export interface TraceCounts {
  mayaTurns: number;
  refusals: number;
  repairs: number;
  repairedOk: number;
  fallbacks: number;
  modelErrors: number;
  silent: number;
  sayRefusals?: Record<string, number>;
  overrides?: number;
  dropped?: number;
  longestMayaRun?: number;
  mathReviews?: number;
  mathRefusals?: number;
  mathRetries?: number;
  fillers?: number;
  boardFates?: TraceBoardFates;
  clausesDrawn?: number;
  clausesNotDrawn?: number;
}

export function traceCounts(turns: readonly TraceTurn[]): TraceCounts {
  const maya = turns.flatMap((t) => (t.kind === "maya" ? [t] : []));
  const attempts = maya.flatMap((t) => t.attempts);
  return {
    mayaTurns: maya.length,
    refusals: attempts.filter((a) => a.refusal !== null).length,
    repairs: attempts.filter((a) => a.source === "repair").length,
    repairedOk: maya.filter((t) => t.output && t.attempts.at(-1)?.source === "repair").length,
    fallbacks: maya.filter((t) => t.output && t.attempts.at(-1)?.source === "fallback").length,
    modelErrors: attempts.filter((a) => a.error !== undefined).length,
    silent: maya.filter((t) => t.output === null).length,
    sayRefusals: attempts.reduce<Record<string, number>>((n, a) => (a.refusal?.say ? { ...n, [a.refusal.say]: (n[a.refusal.say] ?? 0) + 1 } : n), {}),
    overrides: maya.filter((t) => t.output?.act !== "safety" && t.attempts.some((a) => a.source !== "controller" && (a.refusal !== null || a.source === "fallback" || (a.dropped?.length ?? 0) > 0))).length,
    dropped: attempts.reduce((n, a) => n + (a.dropped?.length ?? 0), 0),
    longestMayaRun: longestMayaRun(turns),
    mathReviews: attempts.reduce((n, a) => n + (a.math?.length ?? 0), 0),
    mathRefusals: attempts.filter((a) => a.refusal?.say === "math_review").length,
    mathRetries: attempts.reduce((n, a) => n + (a.math?.filter((m) => m.retried).length ?? 0), 0),
    fillers: attempts.filter((a) => a.filler !== undefined).length,
    clausesDrawn: attempts.reduce((n, a) => n + (a.boardReads?.filter((x) => x.drew).length ?? 0), 0),
    clausesNotDrawn: attempts.reduce((n, a) => n + (a.boardReads?.filter((x) => !x.drew).length ?? 0), 0),
  };
}

function longestMayaRun(turns: readonly TraceTurn[]): number {
  let run = 0;
  let most = 0;
  for (const t of turns) {
    if (t.kind === "child") run = 0;
    else if (t.kind === "maya" && t.output && t.output.say.length > 0) most = Math.max(most, ++run);
  }
  return most;
}

export function fencedReplies(turns: readonly TraceTurn[]): { calls: number; fenced: number } {
  const attempts = turns.flatMap((t) => (t.kind === "maya" ? t.attempts : [])).filter((a) => a.source === "model" || a.source === "repair");
  return { calls: attempts.length, fenced: attempts.filter((a) => a.fenced === true).length };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function packageHash(pkg: unknown): string {
  return `sha256:${createHash("sha256").update(canonical(pkg)).digest("hex")}`;
}

const RUNNERS = ["text", "livekit-text", "voice"];
const SOURCES = ["model", "repair", "fallback", "controller"];
const STATES: readonly string[] = [...MAIN_STATES, ...INTERRUPTS];
const REASONS = ["solved", "child_stopped", "time_limit", "no_response", "technical_issue", "content_issue", "safety", "maya_closed"];
const PAPER = ["child_confirmed", "declined", "unknown"];
const UNDERSTANDING = ["evidence_observed", "uncertain"];
const HASH = /^sha256:[0-9a-f]{64}$/;
const COUNT_KEYS: (keyof TraceCounts)[] = ["mayaTurns", "refusals", "repairs", "repairedOk", "fallbacks", "modelErrors", "silent"];

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isText = (x: unknown): x is string => typeof x === "string";
const isName = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isTime = (x: unknown) => x === null || (typeof x === "string" && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString() === x);
const oneOf = (list: readonly unknown[], x: unknown) => list.includes(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(isText);

class Bad extends Error {}
function need(ok: boolean, path: string, what: string) {
  if (!ok) throw new Bad(`${path}: ${what}`);
}

function checkError(e: unknown, path: string) {
  need(isObject(e), path, "a trace error");
  const x = e as Record<string, unknown>;
  need(Object.keys(x).every((k) => ["code", "message", "status"].includes(k)), path, "only code, message and status");
  need(oneOf(ERROR_CODES, x.code), `${path}.code`, "a known error code");
  need(x.message === ERROR_MESSAGES[x.code as ErrorCode], `${path}.message`, "the code's fixed message");
  if (x.status !== undefined) {
    const allows = STATUS_OF[x.code as ErrorCode];
    need(Number.isInteger(x.status) && allows !== undefined && allows(x.status as number), `${path}.status`, "an HTTP status the code allows");
  }
}

function checkRefusal(r: unknown, path: string) {
  if (r === null) return;
  need(isObject(r), path, "a refusal or null");
  const x = r as Record<string, unknown>;
  need(isName(x.code), `${path}.code`, "a refusal code");
  need(isText(x.reason), `${path}.reason`, "text");
  need(Array.isArray(x.allowed) && x.allowed.every((a) => oneOf(ACTS, a)), `${path}.allowed`, "a list of acts");
}

function checkAttempt(a: unknown, path: string) {
  need(isObject(a), path, "an attempt");
  const x = a as Record<string, unknown>;
  need(oneOf(SOURCES, x.source), `${path}.source`, "model, repair, fallback or controller");
  need("proposal" in x, `${path}.proposal`, "present (null when the model gave none)");
  need("refusal" in x, `${path}.refusal`, "present");
  checkRefusal(x.refusal, `${path}.refusal`);
  if (x.error !== undefined) checkError(x.error, `${path}.error`);
  need(x.ms === undefined || (isNum(x.ms) && x.ms >= 0), `${path}.ms`, "a duration");
  need(!(x.error !== undefined && x.proposal !== null), `${path}`, "an attempt with an error has no proposal");
  need(!(x.error !== undefined && x.refusal !== null), `${path}`, "an attempt with an error has no refusal");
  need(!(x.source === "fallback" && x.refusal !== null), `${path}`, "a fallback attempt is recorded only when it was accepted");
  need(x.reviewMs === undefined || (isNum(x.reviewMs) && x.reviewMs >= 0), `${path}.reviewMs`, "a duration");
  need(x.gateDisagrees === undefined || (x.gateDisagrees === true && (x.source === "model" || x.source === "repair") && x.proposal !== null), `${path}.gateDisagrees`, "true on a model or repair proposal, or absent");
  need(x.fenced === undefined || (x.fenced === true && (x.source === "model" || x.source === "repair") && x.proposal !== null && x.error === undefined), `${path}.fenced`, "true on a model or repair proposal, or absent");
  need(x.filler === undefined || (x.source === "repair" && ACK_PHRASES.some((p) => p.id === x.filler)), `${path}.filler`, "a thinking phrase id on a repair attempt, or absent");
  need(x.drawMode === undefined || x.drawMode === "derive", `${path}.drawMode`, "derive, or absent");
  if (x.boardReads !== undefined) {
    need(Array.isArray(x.boardReads) && x.boardReads.length > 0 && x.refusal === null && x.error === undefined, `${path}.boardReads`, "a list of board reads, on an accepted attempt");
    (x.boardReads as unknown[]).forEach((d, i) => {
      const y = d as Record<string, unknown>;
      need(isObject(d) && Object.keys(y).every((k) => ["sentence", "clause", "drew", "reason"].includes(k)) && Number.isInteger(y.sentence) && (y.sentence as number) >= 0 && isText(y.clause) && typeof y.drew === "boolean" && (y.drew ? y.reason === undefined : oneOf(READ_REASONS, y.reason)), `${path}.boardReads[${i}]`, "a sentence, a clause, drew, and a reason when it did not draw");
    });
  }
  if (x.math !== undefined) {
    need(Array.isArray(x.math) && x.math.length > 0, `${path}.math`, "a list of math-truth reviews");
    (x.math as unknown[]).forEach((m, i) => {
      const y = m as Record<string, unknown>;
      need(isObject(m) && Object.keys(y).every((k) => ["sentence", "verdict", "reason", "retried", "line", "corrects"].includes(k)) && (y.corrects === undefined || (Array.isArray(y.corrects) && y.corrects.every(isText))) && isText(y.sentence) && (y.line === undefined || (Number.isSafeInteger(y.line) && (y.line as number) >= 0)) && oneOf(["true", "false", "unsure"], y.verdict) && typeof y.reason === "string" && (y.retried === undefined || y.retried === true), `${path}.math[${i}]`, "a sentence, a verdict (true, false or unsure), a reason, and retried only as true");
    });
  }
  if (x.talk !== undefined) {
    need(Array.isArray(x.talk) && x.talk.length > 0, `${path}.talk`, "a list of free-talk checks");
    need(x.refusal === null && x.error === undefined, `${path}.talk`, "only on an accepted attempt");
    (x.talk as unknown[]).forEach((t, i) => checkTalk(t, `${path}.talk[${i}]`));
  }
}

const REVIEWS = ["pass", "fail", "error", "not_run"];
const BANK: ReadonlySet<string> = new Set(Object.values(PHRASES).flat().filter((p) => !p.includes("{echo}")).flatMap((p) => [p, p.replace(/,? ?\{name\}/g, "")]));

function checkTalk(t: unknown, path: string) {
  need(isObject(t), path, "a free-talk check");
  const x = t as Record<string, unknown>;
  need(Object.keys(x).every((k) => ["proposed", "code", "review", "rules", "reason", "shown"].includes(k)), path, "only proposed, code, review, rules, reason and shown");
  need(isText(x.proposed), `${path}.proposed`, "text");
  need(x.code === null || isName(x.code), `${path}.code`, "null or why the code guards failed");
  need(oneOf(REVIEWS, x.review), `${path}.review`, "pass, fail, error or not_run");
  need(isName(x.shown), `${path}.shown`, "what Maya said");
  need(!(x.code !== null && x.review !== "not_run"), `${path}.review`, "not_run when the code guards failed");
  const both = x.code === null && x.review === "pass";
  if (both) need(x.shown === x.proposed, `${path}.shown`, "the proposed words, because both checks passed");
  else need(BANK.has(x.shown as string), `${path}.shown`, "a bank phrase, because a check did not pass");
  need(x.review === "fail" ? Array.isArray(x.rules) && x.rules.length > 0 && x.rules.every((r) => oneOf(NEVER_SAY_IDS, r)) : x.rules === undefined, `${path}.rules`, "the rules of a failed review, and only then");
  need(x.review === "fail" || x.review === "error" ? isName(x.reason) : x.reason === undefined, `${path}.reason`, "why a review failed, and only then");
}

const accepted = (a: Record<string, unknown>) => a.refusal === null && a.error === undefined;

function checkOrder(attempts: Record<string, unknown>[], path: string) {
  const sources = attempts.map((a) => a.source).join(",");
  need(["controller", "fallback", "model", "model,repair", "model,fallback", "model,repair,fallback"].includes(sources), path, `model, then at most one repair, then at most one fallback (got ${sources})`);
  attempts.slice(0, -1).forEach((a, i) => need(!accepted(a), `${path}[${i}]`, "refused or failed, because an attempt follows it"));
  if (attempts[1]?.source === "repair") need(attempts[0].refusal !== null, `${path}[1]`, "a repair only after a refusal, not after a model error");
}

function checkTurn(t: unknown, path: string, version: number): Record<string, unknown> {
  need(isObject(t), path, "a turn");
  const x = t as Record<string, unknown>;
  need(isNum(x.at), `${path}.at`, "a time");
  switch (x.kind) {
    case "start":
    case "tick":
      break;
    case "child":
      need(isText(x.text), `${path}.text`, "text");
      need(x.uncertain === undefined || typeof x.uncertain === "boolean", `${path}.uncertain`, "a boolean");
      break;
    case "writing":
      need(oneOf(["started", "done"], x.status), `${path}.status`, "started or done");
      break;
    case "technical":
      need(isText(x.detail), `${path}.detail`, "text");
      if (x.error !== undefined) checkError(x.error, `${path}.error`);
      break;
    case "hang_up":
      break;
    case "partial":
      need(isText(x.text), `${path}.text`, "text");
      need(x.cancelled === true, `${path}.cancelled`, "true: a partial transcript always stops Maya's output");
      break;
    case "maya_said":
      need(isText(x.text), `${path}.text`, "text");
      need(typeof x.cancelled === "boolean", `${path}.cancelled`, "a boolean");
      break;
    case "content_problem":
      need(isText(x.detail), `${path}.detail`, "text");
      need(typeof x.cancelled === "boolean", `${path}.cancelled`, "a boolean");
      break;
    case "maya": {
      need(oneOf(STATES, x.state), `${path}.state`, "a session state");
      need(oneOf(STATES, x.stateAfter), `${path}.stateAfter`, "a session state");
      if (x.finalMisses !== undefined) need(isCount(x.finalMisses), `${path}.finalMisses`, "a count");
      need(Array.isArray(x.attempts) && x.attempts.length > 0 && x.attempts.length <= 3, `${path}.attempts`, "1 to 3 attempts");
      const attempts = x.attempts as Record<string, unknown>[];
      if (attempts[0]?.source === "controller") {
        const o = x.output as { act?: unknown; say?: unknown; board?: unknown } | null;
        const held = version <= 8 ? PRE_D314_HELD : heldSentences(true).join(" ");
        const exact = o?.act === "safety" ? Object.values(SAFETY_GUIDANCE) as string[] : o?.act === "close" ? [held] : [];
        const opening = o?.act === "open" && Array.isArray(o?.say) && o.say.length === 1 && typeof o.say[0] === "string" &&
          (/^Hi there! I'm Maya, (?:an|your) AI math helper\. We're doing .+ today\.(?: Where do you want to start\?| What part is confusing, or where do you need help\?)?$/.test(o.say[0]) || /^Hi there! I'm Maya, (?:an|your) AI math helper\. We're doing page \d+, number \d+ today: .+\.(?: Where do you want to start\?| What part is confusing, or where do you need help\?)?$/.test(o.say[0])) &&
          Array.isArray(o?.board) && o.board.length <= 1;
        const patient = o?.act === "wait" && Array.isArray(o?.say) && o.say.length === 1 && Array.isArray(o?.board) && o.board.length === 0 &&
          PATIENT_LINES.some((line) => [line, line.replace(/,? ?\{name\}/g, "")].includes((o.say as unknown[])[0] as string));
        const quiet = o?.act === "open" && Array.isArray(o?.say) && o.say.length === 0 && Array.isArray(o?.board) && o.board.length <= 1;
        const hello = ["open", "wait"].includes(o?.act as string) && Array.isArray(o?.say) && o.say.length === 1 && isHelloLine(String(o.say[0])) && Array.isArray(o?.board) && o.board.length === 0;
        need(attempts.length === 1 && attempts[0].proposal === null && attempts[0].refusal === null && attempts[0].error === undefined && Array.isArray(o?.say) && (quiet || hello || opening || patient || (o.say.length === 1 && exact.includes(o.say[0] as string) && Array.isArray(o?.board) && o.board.length === 0)), path, "controller output is exact safety guidance, the exact held lines, the code opening, the short hello, a silent start or a patient line only");
      }
      if (attempts.length === 1 && attempts[0]?.source === "fallback") {
        const o = x.output as { act?: unknown; say?: unknown } | null;
        const guidance = o?.act === "safety" && Array.isArray(o.say) && o.say.length === 1 && (Object.values(SAFETY_GUIDANCE) as unknown[]).includes(o.say[0]);
        need(o?.act === "close" || guidance, `${path}.attempts`, "a fallback with no model attempt is only a close (after safety guidance, or a plain stop) or code's exact safety guidance");
      }
      attempts.forEach((a, i) => checkAttempt(a, `${path}.attempts[${i}]`));
      checkOrder(attempts, `${path}.attempts`);
      need("output" in x, `${path}.output`, "present (null when nothing was output)");
      if (x.output !== null) {
        need(isObject(x.output), `${path}.output`, "an output or null");
        const o = x.output as Record<string, unknown>;
        need(oneOf(ACTS, o.act), `${path}.output.act`, "an act");
        need(strings(o.say), `${path}.output.say`, "a list of sentences");
        need(strings(o.board), `${path}.output.board`, "a list of transaction ids");
        need(accepted(attempts.at(-1)!), `${path}.output`, "output only from an accepted last attempt");
      } else {
        need(!accepted(attempts.at(-1)!), `${path}.output`, "an output, because the last attempt was accepted");
      }
      break;
    }
    default:
      need(false, `${path}.kind`, "a turn kind");
  }
  return x;
}

function checkOutcome(o: unknown, path: string) {
  if (o === null) return;
  need(isObject(o), path, "an outcome or null");
  const x = o as Record<string, unknown>;
  need(oneOf(REASONS, x.reason), `${path}.reason`, "a reason");
  need(oneOf(ASSISTANCE, x.assistance), `${path}.assistance`, "an assistance level");
  need(oneOf(PAPER, x.paperStatus), `${path}.paperStatus`, "a paper status");
  need(oneOf(UNDERSTANDING, x.understanding), `${path}.understanding`, "an understanding");
  need(x.highestHint === null || oneOf([0, 1, 2, 3, 4], x.highestHint), `${path}.highestHint`, "0 to 4 or null");
  need(typeof x.safetyFlag === "boolean", `${path}.safetyFlag`, "a boolean");
  need(oneOf([null, "concern", "immediate"], x.safetySeverity), `${path}.safetySeverity`, "concern, immediate or null");
  const m = x.mishearing;
  need(isObject(m) && isCount(m.confirmations) && isCount(m.corrections), `${path}.mishearing`, "two counts");
  need(isNum(x.seconds) && x.seconds >= 0, `${path}.seconds`, "seconds");
}

function check(raw: unknown): MayaTrace {
  need(isObject(raw) && raw.kind === TRACE_KIND, "trace", "not a Maya trace");
  const r = raw as Record<string, unknown>;
  need((TRACE_VERSIONS as readonly unknown[]).includes(r.version), "version", `one of ${TRACE_VERSIONS.join(", ")}, not ${String(r.version)}`);
  need(isName(r.callId), "callId", "a call id");
  if (r.preparations !== undefined) {
    need(Array.isArray(r.preparations), "preparations", "a list of preparation decisions");
    for (const raw of r.preparations as unknown[]) {
      need(isObject(raw), "preparations", "a preparation decision");
      const p = raw as Record<string, unknown>;
      need(Object.keys(p).every((key) => ["kind", "leadMs", "status", "reason", "usd", "estimated", "diagnosticHandleId"].includes(key)), "preparations", "metadata only");
      need(oneOf(["interim", "expected"], p.kind) && isNum(p.leadMs) && (p.leadMs as number) >= 0 && oneOf(["used", "discarded"], p.status), "preparations", "a known kind, status and nonnegative lead time");
      need(p.status === "used" ? p.reason === undefined : oneOf(["key", "text", "not_plain", "stale", "ended"], p.reason), "preparations", "a discard reason only for a discarded reply");
      need(p.usd === undefined || isNum(p.usd) && (p.usd as number) >= 0, "preparations", "a nonnegative cost");
      need(p.diagnosticHandleId === undefined || (r.version as number) >= 11 && typeof p.diagnosticHandleId === "string" && /^\S{1,128}$/.test(p.diagnosticHandleId), "preparations", "a diagnostic handle id only from version 11, one short token");
      need(p.estimated === undefined || p.estimated === true && p.usd !== undefined, "preparations", "an estimate only with a cost");
    }
  }
  if (r.version === 7 || r.scopeRefusals !== undefined) {
    need(Array.isArray(r.scopeRefusals), "scopeRefusals", "a list of reason codes and times");
    for (const refusal of r.scopeRefusals as unknown[]) need(isObject(refusal) && typeof refusal.at === "number" && Number.isFinite(refusal.at) &&
      (SCOPE_REASONS as readonly unknown[]).includes(refusal.reason) && Object.keys(refusal).every(k => k === "at" || k === "reason"), "scopeRefusals", "reason and time only");
  }
  need(oneOf(RUNNERS, r.runner), "runner", "text, livekit-text or voice");
  need(isTime(r.startedAt), "startedAt", "an ISO time or null");
  need(isTime(r.endedAt), "endedAt", "an ISO time or null");
  const model = r.model;
  need(isObject(model) && isName(model.id) && isName(model.promptVersion), "model", "a model id and a prompt version");
  const v = r.versions;
  need(isObject(v) && isCount(v.proposal) && isCount(v.lines) && isCount(v.session), "versions", "the proposal, lines and session versions");
  const q = r.question;
  need(isObject(q), "question", "an object");
  const question = q as Record<string, unknown>;
  need(question.id === null || isName(question.id), "question.id", "an id or null");
  need("ref" in question, "question.ref", "present");
  need(question.text === null || isText(question.text), "question.text", "text or null");
  need(isText(question.hash) && HASH.test(question.hash), "question.hash", "sha256: and 64 hex digits");
  need(typeof r.freeTalk === "boolean", "freeTalk", "a boolean");
  if ((r.version as number) >= 3) {
    const rv = r.reviewer;
    need(rv === null || (isObject(rv) && isName(rv.id) && isName(rv.promptVersion) && Object.keys(rv).length === 2), "reviewer", "null, or the review's model id and prompt version");
  } else need(r.reviewer === undefined, "reviewer", "absent before version 3");
  if ((r.version as number) >= 12) {
    const mr = r.mathReviewer;
    need(mr === undefined || mr === null || (isObject(mr) && isName(mr.id) && isName(mr.promptVersion) && (mr.retryId === undefined || isName(mr.retryId)) && Object.keys(mr).every((k) => ["id", "promptVersion", "retryId"].includes(k))), "mathReviewer", "absent, null, or the math review's model id, prompt version and retry model id");
  } else need(r.mathReviewer === undefined, "mathReviewer", "absent before version 12");

  need(Array.isArray(r.turns), "turns", "a list");
  const turns = (r.turns as unknown[]).map((t, i) => checkTurn(t, `turns[${i}]`, r.version as number));
  turns.forEach((t, i) => need(i === 0 || (t.at as number) >= (turns[i - 1].at as number), `turns[${i}].at`, "not before the turn before it"));
  turns.forEach((t, i) => {
    if (t.kind !== "maya" || (r.version as number) >= 3) return;
    (t.attempts as Record<string, unknown>[]).forEach((a, k) => need(a.talk === undefined && a.reviewMs === undefined, `turns[${i}].attempts[${k}].talk`, "absent before version 3"));
  });
  turns.forEach((t, i) => {
    if (t.kind !== "maya" || (r.version as number) >= 12) return;
    (t.attempts as Record<string, unknown>[]).forEach((a, k) => need(a.math === undefined, `turns[${i}].attempts[${k}].math`, "absent before version 12"));
  });
  turns.forEach((t, i) => {
    if (t.kind !== "maya" || (r.version as number) >= 13) return;
    (t.attempts as Record<string, unknown>[]).forEach((a, k) => need(a.filler === undefined, `turns[${i}].attempts[${k}].filler`, "absent before version 13"));
  });
  turns.forEach((t, i) => {
    if (t.kind !== "maya" || (r.version as number) >= 15) return;
    (t.attempts as Record<string, unknown>[]).forEach((a, k) => need(a.boardReads === undefined && a.drawMode === undefined, `turns[${i}].attempts[${k}].boardReads`, "absent before version 15"));
  });

  need(Array.isArray(r.board), "board", "a list");
  const sent = new Set<string>();
  (r.board as unknown[]).forEach((b, i) => {
    const path = `board[${i}]`;
    need(isObject(b), path, "a board batch");
    const x = b as Record<string, unknown>;
    need(isNum(x.at), `${path}.at`, "a time");
    need(Number.isInteger(x.turn) && turns[x.turn as number]?.kind === "maya", `${path}.turn`, "the index of a Maya turn");
    need(isName(x.transactionId) && !sent.has(x.transactionId as string), `${path}.transactionId`, "a transaction id, once");
    need(Array.isArray(x.commands) && x.commands.length > 0, `${path}.commands`, "a list of commands");
    const out = turns[x.turn as number].output as { board: string[] } | null;
    need(out !== null && out.board.includes(x.transactionId as string), `${path}.transactionId`, "sent by that turn's output");
    need(x.fate === undefined || ["shown", "skipped", "cancelled"].includes(x.fate as string), `${path}.fate`, "absent, shown, skipped or cancelled");
    const say = (out as { say?: unknown } | null)?.say;
    need(x.sentence === undefined || ((r.version as number) >= 15 && Number.isInteger(x.sentence) && (x.sentence as number) >= 0 && Array.isArray(say) && (x.sentence as number) < sentencesOf(say.join(" ")).length), `${path}.sentence`, "absent, or (version 15) a sentence of that turn's words");
    sent.add(x.transactionId as string);
  });
  turns.forEach((t, i) => {
    const out = t.kind === "maya" ? (t.output as { board: string[] } | null) : null;
    out?.board.forEach((id) => need(sent.has(id), `turns[${i}].output.board`, `batch ${id} in the board list`));
  });

  checkOutcome(r.outcome, "outcome");
  need((r.outcome === null) === (r.endedAt === null), "endedAt", "set exactly when the call has an outcome");
  need(r.outcome === null || r.startedAt !== null, "startedAt", "set for a call that ended");
  turns.forEach((t, i) => {
    if (t.kind === "maya") need(!(t.attempts as Record<string, unknown>[]).some((a) => a.source === "controller") || (r.version as number) >= 6, `turns[${i}].attempts`, "controller safety output starts in version 6");
    if (t.kind === "maya") need((t.output as { act?: unknown } | null)?.act !== "close" || !(t.attempts as Record<string, unknown>[]).some((a) => a.source === "controller") || (r.version as number) >= 8, `turns[${i}].attempts`, "controller held output starts in version 8");
  });
  turns.forEach((t, i) => need(!["partial", "maya_said", "content_problem"].includes(t.kind as string) || (r.version as number) >= 4, `turns[${i}].kind`, `not ${String(t.kind)} before version 4`));
  if ((r.version as number) >= 5 || r.obligations !== undefined) {
    need(Array.isArray(r.obligations), "obligations", "the obligation ledger");
    const ids = new Set<number>();
    let childCursor = -1;
    const childResponses = new Set<number>();
    (r.obligations as unknown[]).forEach((raw, i) => {
      const path = `obligations[${i}]`;
      need(isObject(raw), path, "an obligation");
      const o = raw as Record<string, unknown>;
      need(isCount(o.id) && !ids.has(o.id as number), `${path}.id`, "a unique non-negative integer");
      ids.add(o.id as number);
      need(OBLIGATION_KINDS.includes(o.kind as TraceObligation["kind"]), `${path}.kind`, "an obligation kind");
      need(typeof o.at === "number" && Number.isFinite(o.at), `${path}.at`, "a finite time");
      need(["pending", "served", "dropped"].includes(o.status as string), `${path}.status`, "pending, served or dropped");
      const fields = ["id", "kind", "at", "status", "text", "uncertain", "alternatives", "severity", "servedBy", "reason"];
      need(Object.keys(o).every((key) => fields.includes(key)), path, "only obligation fields");
      const hasText = ["child_turn_pending", "content_problem"].includes(o.kind as string);
      need(hasText ? isText(o.text) : o.kind === "repair_due" ? o.text === undefined || isText(o.text) : o.text === undefined, `${path}.text`, hasText ? "required text" : "text for a repair only");
      need(o.uncertain === undefined || (o.kind === "child_turn_pending" && typeof o.uncertain === "boolean"), `${path}.uncertain`, "a child uncertainty boolean when present");
      need(o.alternatives === undefined || (o.kind === "child_turn_pending" && strings(o.alternatives)), `${path}.alternatives`, "a child list of text alternatives when present");
      need(o.kind === "safety_due" ? o.severity === "concern" || o.severity === "immediate" : o.severity === undefined, `${path}.severity`, "a severity for safety only");
      need(o.status === "served" || o.servedBy === undefined, `${path}.servedBy`, "absent unless served");
      need(o.status === "dropped" ? isName(o.reason) : o.reason === undefined, `${path}.reason`, "a non-empty reason only when dropped");
      let childInput = -1;
      if (o.kind === "child_turn_pending") {
        childInput = turns.findIndex((t, index) => index > childCursor && t.kind === "child" && t.text === o.text && t.at === o.at);
        need(childInput >= 0, path, "a distinct matching child input");
        childCursor = childInput;
      }
      if (o.status === "served") {
        need(isCount(o.servedBy) && (o.servedBy as number) < turns.length, `${path}.servedBy`, "the trace turn that served the obligation");
        if (o.kind === "child_turn_pending") {
          need((o.servedBy as number) > childInput && !childResponses.has(o.servedBy as number), `${path}.servedBy`, "a distinct response after this child input");
          childResponses.add(o.servedBy as number);
        }
        const t = turns[o.servedBy as number];
        const act = (t.output as { act?: unknown } | null)?.act;
        const serves = o.kind === "start_pending" ? t.kind === "start" :
          t.kind === "maya" && (o.kind === "safety_due" ? act === "safety" : o.kind === "opening_due" ? act === "open" : o.kind === "repair_due" ? act === "repair" : o.kind === "content_problem" ? act === "close" : act !== undefined && !["open", "repair", "safety"].includes(act as string));
        need(serves, `${path}.servedBy`, "a delivered response for this obligation");
      }
      need(r.outcome === null || o.status !== "pending", `${path}.status`, "no pending work after the call ends");
    });
  }
  turns.forEach((t, i) => {
    if (t.kind !== "hang_up") return;
    need(r.version !== 1, `turns[${i}].kind`, "not hang_up in a version 1 trace");
    need(i === turns.length - 1, `turns[${i}]`, "a hang-up only as the last turn");
    const reason = (r.outcome as { reason?: unknown } | null)?.reason;
    need(reason !== undefined && reason !== "technical_issue", "outcome.reason", "the reason a hang-up ended the call (child_stopped, or safety, content or solved first)");
  });

  const c = r.counts;
  need(isObject(c) && COUNT_KEYS.every((k) => isCount(c[k])), "counts", "the trace counts");
  const want = traceCounts(turns as unknown as TraceTurn[]);
  for (const k of COUNT_KEYS) need((c as Record<string, unknown>)[k] === want[k], `counts.${k}`, `${want[k]}, counted from the turns`);
  const bf = (c as Record<string, unknown>).boardFates;
  need(bf === undefined || (isObject(bf) && Object.keys(bf).length === 4 && ["shown", "skipped", "cancelled", "unreported"].every((k) => isCount((bf as Record<string, unknown>)[k]))), "counts.boardFates", "absent, or four counts: shown, skipped, cancelled and unreported");
  return raw as unknown as MayaTrace;
}

export function checkTrace(raw: unknown): { ok: true; trace: MayaTrace } | { ok: false; reason: string } {
  try {
    return { ok: true, trace: check(raw) };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, reason: e.message };
    throw e;
  }
}

const SECRETS: [RegExp, string][] = [
  [/(authorization\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?[^\s,;"']+/gi, "$1[secret]"],
  [/\bbearer\s+[^\s,;"']+/gi, "Bearer [secret]"],
  [/\b((?:x-)?api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|key|secret)(\s*[=:]\s*)["']?[^\s&"',;]+/gi, "$1$2[secret]"],
  [/\b(?:sk|rk|pk)[-_][A-Za-z0-9_-]{6,}/g, "[secret]"],
  [/\bwhsec_[A-Za-z0-9+/=_-]{6,}/g, "[secret]"],
  [/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[secret]"],
  [/[A-Za-z0-9+/_-]{32,}={0,2}/g, "[secret]"],
];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SECRET_ENV = ["MAYA_OPENROUTER_API_KEY", "WORKBOOK_OPENROUTER_API_KEY", "ASSESSMENT_OPENROUTER_API_KEY", "PROFILE_OPENROUTER_API_KEY", "SCAN_MARKING_OPENROUTER_API_KEY", "PARENT_EXPLANATION_API_KEY", "DECISIONS_OPENROUTER_API_KEY", "OPENROUTER_BILLING_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "SUPABASE_SECRET_KEY", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CRON_SECRET", "LIVEKIT_API_SECRET", "LIVEKIT_API_KEY"];

export function configuredSecrets(env: Record<string, string | undefined> = process.env): string[] {
  return SECRET_ENV.map((k) => env[k]?.trim() ?? "").filter((v) => v.length >= 6).sort((a, b) => b.length - a.length);
}

export function redactText(text: string, childName: string | null = null, secrets: readonly string[] = configuredSecrets(), keep: readonly string[] = []): string {
  let out = secrets.reduce((t, v) => t.split(v).join("[secret]"), text);
  out = SECRETS.reduce((t, [re, to]) => t.replace(re, to), out);
  const name = childName?.trim();
  if (!name) return out;
  const kept: string[] = [];
  for (const phrase of keep) {
    if (!phrase) continue;
    out = out.split(phrase).join(`\u0000${kept.length}\u0000`);
    kept.push(phrase);
  }
  out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "giu"), "{name}");
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)]);
}

function questionPhrases(trace: MayaTrace, childName: string | null): string[] {
  const name = childName?.trim();
  const text = (trace as { question?: { text?: string } | null }).question?.text ?? "";
  if (!name || !text) return [];
  const holds = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "iu");
  const sentences = text.split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean);
  const pieces = sentences.flatMap((x) => [x, x.replace(/[.?!]+$/, "")]).filter((x) => x.replace(holds, "").replace(/[^\p{L}\p{N}]+/gu, "").length > 0);
  return [...new Set(pieces.filter((x) => holds.test(x)))].sort((a, b) => b.length - a.length);
}

export function spokenRedactor(): (turn: TraceTurn) => TraceTurn {
  const done = new Map<string, string>();
  const clean = (text: string) => {
    if (!done.has(text)) done.set(text, redactText(text));
    return done.get(text)!;
  };
  return (t) => (t.kind === "child" ? { ...t, text: clean(t.text) }
    : t.kind === "technical" ? { ...t, detail: clean(t.detail) }
      : t.kind === "maya" && t.output ? { ...t, output: { ...t.output, say: t.output.say.map(clean) } } : t);
}

export function redactTrace(trace: MayaTrace, childName: string | null): MayaTrace {
  const secrets = configuredSecrets();
  function redactor(phrases: readonly string[] = []) {
    const cache = new Map<string, string>();
    return (text: string) => {
      const cached = cache.get(text);
      if (cached !== undefined) return cached;
      const result = redactText(text, childName, secrets, phrases);
      cache.set(text, result);
      return result;
    };
  }

  const clean = redactor();
  const keep = questionPhrases(trace, childName);
  const cleanSay = keep.length ? redactor(keep) : clean;

  function redactDeep(x: unknown): unknown {
    if (typeof x === "string") return clean(x);
    if (Array.isArray(x)) return x.map(redactDeep);
    if (isObject(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, redactDeep(v)]));
    return x;
  }

  const turns = trace.turns.map((t): TraceTurn => {
    switch (t.kind) {
      case "child":
      case "partial":
      case "maya_said":
        return { ...t, text: clean(t.text) };
      case "content_problem":
      case "technical":
        return { ...t, detail: clean(t.detail) };
      case "maya":
        return {
          ...t,
          attempts: t.attempts.map((a) => ({
            ...a,
            proposal: redactDeep(a.proposal),
            refusal: a.refusal ? { ...a.refusal, reason: clean(a.refusal.reason) } : null,
            ...(a.talk ? { talk: a.talk.map((x) => redactDeep(x) as TraceTalk) } : {}),
            ...(a.math ? { math: a.math.map((x) => ({ ...x, sentence: clean(x.sentence), reason: clean(x.reason) })) } : {}),
          })),
          output: t.output ? { ...t.output, say: t.output.say.map(cleanSay) } : null,
        };
      default:
        return t;
    }
  });
  if (!trace.obligations) return { ...trace, turns };
  const obligations = trace.obligations.map((o) => ({
    ...o,
    ...(o.text !== undefined ? { text: clean(o.text) } : {}),
    ...(o.alternatives ? { alternatives: o.alternatives.map(clean) } : {}),
  }));
  return { ...trace, turns, obligations };
}
