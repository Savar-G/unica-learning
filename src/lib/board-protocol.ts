import { addChildInk, applyBatch, createScene, type ApplyResult, type Batch, type GlyphSet, type Notice, type PageSize, type Refusal, type Scene, type TimedPath } from "@/lib/board";
import type { SpeechScope } from "@/lib/board-speech";
import type { Stroke } from "@/lib/whiteboard";

export interface Ink {
  page: number;
  stroke: Stroke;
  boardWidth: number;
}

export type BoardEvent = (
  | { kind: "batch"; batchId: string; commands: unknown[] }
  | ({ kind: "ink" } & Ink)
  | { kind: "presented"; batchId: string }
  | { kind: "cancelled"; batchIds: string[]; cancelId?: string }
) & { at?: number };

export interface BoardSnapshot {
  events: BoardEvent[];
}

export type BatchState = "accepted" | "shown" | "presented" | "cancelled";

export type PenHolder = "maya" | "child";

export type BoardRequest =
  | { type: "apply"; sessionId: string; epoch: number; sequence: number; baseRevision: number; batchId: string; utteranceId?: string; scope: SpeechScope; commands: unknown[] }
  | { type: "stop"; sessionId: string; epoch: number; scope: SpeechScope }
  | { type: "release"; sessionId: string; epoch: number; batchId: string; scope: SpeechScope }
  | { type: "cancel"; sessionId: string; epoch: number; cancelId: string; through: number; scope: SpeechScope }
  | { type: "status"; sessionId: string; since: number; part?: number }
  | { type: "reset"; sessionId: string; senderId: string; epoch: number; observedEpoch: number; scope: SpeechScope | null; snapshot: BoardSnapshot };

export interface ReceiverStatus {
  epoch: number;
  scope: SpeechScope | null;
  revision: number;
  pen: PenHolder;
  logLength: number;
}

export type ProtocolCode =
  | "invalid_request"
  | "refused"
  | "duplicate_batch"
  | "out_of_order"
  | "stale_revision"
  | "stale_epoch"
  | "pen_with_child"
  | "wrong_session"
  | "too_large"
  | "behind"
  | "conflict";

export interface EventPart {
  index: number;
  count: number;
  digest: string;
  data: string;
}

export type BoardResponse =
  | ({ ok: true; type: "apply"; batchId: string; state: BatchState } & ReceiverStatus)
  | ({ ok: true; type: "stop" } & ReceiverStatus)
  | ({ ok: true; type: "release"; batchId: string; state: BatchState } & ReceiverStatus)
  | ({ ok: true; type: "cancel"; cancelId: string; at: number | null } & ReceiverStatus)
  | ({ ok: true; type: "status"; log: BoardEvent[]; part?: EventPart } & ReceiverStatus)
  | ({ ok: true; type: "reset" } & ReceiverStatus)
  | ({ ok: false; code: ProtocolCode; reason: string; batchId?: string; refusal?: Refusal } & ReceiverStatus);

export interface BoardTransport {
  call(request: BoardRequest): Promise<BoardResponse>;
}

// External (LiveKit RPC): enforces a 15 KiB UTF-8 maximum payload size on RPC requests and responses.
export const MAX_BATCH_BYTES = 8192;

function byteSize(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Infinity;
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value))
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

const WIDEST = Number.MAX_SAFE_INTEGER;
const WIDEST_STATUS: ReceiverStatus = { epoch: WIDEST, scope: { utteranceId: "\u0000".repeat(64), generation: WIDEST }, revision: WIDEST, pen: "child", logLength: WIDEST };
const STATUS_FRAME_BYTES = byteSize({ ok: true, type: "status", log: [], ...WIDEST_STATUS });
const WHOLE_EVENT_BYTES = MAX_BATCH_BYTES - STATUS_FRAME_BYTES;
const PART_BYTES = MAX_BATCH_BYTES - byteSize({ ok: true, type: "status", log: [], part: { index: WIDEST, count: WIDEST, digest: "ffffffff", data: "" }, ...WIDEST_STATUS });
const MAX_REASON = 300;

function escapedSize(ch: string): number {
  const escaped = JSON.stringify(ch).slice(1, -1);
  if (escaped.length > 1) return escaped.length;
  const code = ch.codePointAt(0)!;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

function eventParts(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  let bytes = 0;
  for (const ch of text) {
    const size = escapedSize(ch);
    if (bytes + size > PART_BYTES) {
      parts.push(part);
      part = "";
      bytes = 0;
    }
    part += ch;
    bytes += size;
  }
  parts.push(part);
  return parts;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isPoint = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n));
const isStroke = (v: unknown) => isObject(v) && typeof v.erase === "boolean" && Number.isFinite(v.w) && Array.isArray(v.pts) && v.pts.every(isPoint);

function isEvent(v: unknown): v is BoardEvent {
  if (!isObject(v) || (v.at !== undefined && (!Number.isFinite(v.at) || (v.at as number) < 0))) return false;
  switch (v.kind) {
    case "batch":
      return isId(v.batchId) && Array.isArray(v.commands);
    case "ink":
      return isCount(v.page, 1) && Number.isFinite(v.boardWidth) && isStroke(v.stroke);
    case "presented":
      return isId(v.batchId);
    case "cancelled":
      return Array.isArray(v.batchIds) && v.batchIds.every(isId) && (v.cancelId === undefined || isId(v.cancelId));
    default:
      return false;
  }
}

const isScope = (v: unknown): v is SpeechScope => isObject(v) && isId(v.utteranceId) && isCount(v.generation, 1);
const sameScope = (a: SpeechScope | null | undefined, b: SpeechScope) => a?.utteranceId === b.utteranceId && a.generation === b.generation;
const scopeKey = (scope: SpeechScope) => JSON.stringify([scope.utteranceId, scope.generation]);

function parseRequest(v: unknown): BoardRequest | null {
  if (!isObject(v) || typeof v.sessionId !== "string") return null;
  switch (v.type) {
    case "apply":
      return isCount(v.epoch, 1) && isCount(v.sequence, 1) && isCount(v.baseRevision) && isId(v.batchId) && (v.utteranceId === undefined || isId(v.utteranceId)) && isScope(v.scope) && Array.isArray(v.commands)
        ? (v as BoardRequest)
        : null;
    case "stop":
      return isCount(v.epoch, 1) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "release":
      return isCount(v.epoch, 1) && isId(v.batchId) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "cancel":
      return isCount(v.epoch, 1) && isId(v.cancelId) && isCount(v.through) && isScope(v.scope) ? (v as BoardRequest) : null;
    case "status":
      return isCount(v.since) && (v.part === undefined || isCount(v.part)) ? (v as BoardRequest) : null;
    case "reset":
      return isId(v.senderId) && isCount(v.epoch, 1) && isCount(v.observedEpoch) && (v.scope === null || isScope(v.scope)) && isObject(v.snapshot) && Array.isArray(v.snapshot.events) && v.snapshot.events.every(isEvent)
        ? (v as BoardRequest)
        : null;
    default:
      return null;
  }
}

export interface Released {
  batchId: string;
  utteranceId?: string;
  drawn: TimedPath[];
  erased: string[];
  notices: Notice[];
}

interface Staged {
  scope: SpeechScope;
  batchId: string;
  sequence: number;
  utteranceId?: string;
  commands: unknown[];
  result: Extract<ApplyResult, { ok: true }>;
}

export interface BoardReceiver {
  handle(request: unknown): BoardResponse;
  scene(): Scene;
  snapshot(): BoardSnapshot;
  staged(): { batchId: string; utteranceId?: string }[];
  scope(): SpeechScope | null;
  release(batchId: string, scope: SpeechScope): Released[];
  presented(batchId: string): void;
  takePen(scope: SpeechScope | null): { cancelled: string[] };
  givePen(): void;
  addInk(ink: Ink): { ok: true; id: string } | { ok: false; reason: string };
  epoch(): number;
}

type SceneOptions = { page?: PageSize; glyphs?: GlyphSet };

export function createBoardReceiver(options: { sessionId: string; epoch?: number; snapshot?: BoardSnapshot; clock?: () => number } & SceneOptions): BoardReceiver {
  let epoch = options.epoch ?? 0;
  let currentScope: SpeechScope | null = null;
  let epochSender: string | null = null;
  let revision = 0;
  const restored = options.snapshot ? restoreScene(options.snapshot, options) : createScene(options);
  if (!restored) throw new Error("The saved board does not replay.");
  let shown: Scene = restored;
  let staged: Staged[] = [];
  let log: BoardEvent[] = structuredClone(options.snapshot?.events ?? []);
  let states = new Map<string, BatchState>();
  let decided = new Map<string, { sequence: number; scope: SpeechScope; refusal?: Refusal }>();
  let cancels = new Map<string, { through: number; scope: SpeechScope; at: number | null }>();
  let nextSequence = 1;
  const stoppedUtterances = new Set<string>();
  let pen: PenHolder = "maya";
  const partsOf = new WeakMap<BoardEvent, { parts: string[]; digest: string }>();

  const append = (event: BoardEvent) => log.push(options.clock ? { ...event, at: options.clock() } : event);
  const status = (): ReceiverStatus => ({ epoch, scope: currentScope ? { ...currentScope } : null, revision, pen, logLength: log.length });
  const planned = () => staged.at(-1)?.result.scene ?? shown;
  const clip = (text: string) => (text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text);
  const fail = (code: ProtocolCode, reason: string, extra: { batchId?: string; refusal?: Refusal } = {}): BoardResponse => {
    const answer: BoardResponse = { ok: false, code, reason: clip(reason), ...extra, ...status() };
    if (!extra.refusal) return answer;
    const refusal = { ...extra.refusal, reason: clip(extra.refusal.reason) };
    const valid = [...(refusal.valid ?? [])];
    const fits = () => byteSize({ ...answer, refusal: { ...refusal, valid } }) <= MAX_BATCH_BYTES;
    while (valid.length > 0 && !fits()) valid.length = Math.floor(valid.length / 2);
    return { ...answer, refusal: refusal.valid ? { ...refusal, valid } : refusal };
  };

  function apply(req: Extract<BoardRequest, { type: "apply" }>): BoardResponse {
    if (req.epoch !== epoch) return fail("stale_epoch", `This batch is from epoch ${req.epoch}; the board is on epoch ${epoch}.`, { batchId: req.batchId });
    const before = decided.get(req.batchId);
    if (before) {
      if (!sameScope(before.scope, req.scope)) return fail("invalid_request", "The batch belongs to another speech generation.");
      if (before.sequence !== req.sequence) return fail("duplicate_batch", `Batch "${req.batchId}" was already sent as number ${before.sequence}.`, { batchId: req.batchId });
      if (before.refusal) return fail("refused", before.refusal.reason, { batchId: req.batchId, refusal: before.refusal });
      return { ok: true, type: "apply", batchId: req.batchId, state: states.get(req.batchId)!, ...status() };
    }
    if (req.sequence !== nextSequence) return fail("out_of_order", `The next batch is number ${nextSequence}, not ${req.sequence}.`, { batchId: req.batchId });
    if (pen === "child") return fail("pen_with_child", "The child has the pen: Maya waits until it comes back.", { batchId: req.batchId });
    if (req.baseRevision !== revision)
      return fail("stale_revision", `The board changed after this batch was planned (revision ${revision}, not ${req.baseRevision}): read it again.`, { batchId: req.batchId });
    if (currentScope && !sameScope(currentScope, req.scope) && (req.scope.generation <= currentScope.generation || staged.length > 0))
      return fail("invalid_request", "Cancel the previous speech plan before staging its replacement.");
    currentScope = { ...req.scope };
    nextSequence++;
    if (stoppedUtterances.has(scopeKey(req.scope))) {
      decided.set(req.batchId, { sequence: req.sequence, scope: req.scope });
      states.set(req.batchId, "cancelled");
      append({ kind: "cancelled", batchIds: [req.batchId] });
      revision++;
      return { ok: true, type: "apply", batchId: req.batchId, state: "cancelled", ...status() };
    }
    const result = applyBatch(planned(), { transactionId: req.batchId, commands: req.commands });
    if (!result.ok) {
      decided.set(req.batchId, { sequence: req.sequence, scope: req.scope, refusal: result.refusal });
      return fail("refused", result.refusal.reason, { batchId: req.batchId, refusal: result.refusal });
    }
    decided.set(req.batchId, { sequence: req.sequence, scope: req.scope });
    staged.push({ batchId: req.batchId, sequence: req.sequence, utteranceId: req.utteranceId, scope: req.scope, commands: req.commands, result });
    states.set(req.batchId, "accepted");
    revision++;
    return { ok: true, type: "apply", batchId: req.batchId, state: "accepted", ...status() };
  }

  function cancelStaged(scope: SpeechScope, through = Infinity, cancelId?: string): number | null {
    if (!sameScope(currentScope, scope)) return null;
    const dropped = staged.filter((s) => sameScope(s.scope, scope) && s.sequence <= through);
    if (dropped.length === 0) return null;
    const kept: Staged[] = [];
    let scene = shown;
    let rest = staged.filter((s) => s.sequence > through);
    while (rest.length > 0) {
      const [next, ...after] = rest;
      const result = applyBatch(scene, { transactionId: next.batchId, commands: next.commands });
      if (!result.ok) break;
      kept.push({ ...next, result });
      scene = result.scene;
      rest = after;
    }
    const cancelled = [...dropped, ...rest].map((s) => s.batchId);
    for (const id of cancelled) states.set(id, "cancelled");
    staged = kept;
    append(cancelId === undefined ? { kind: "cancelled", batchIds: cancelled } : { kind: "cancelled", batchIds: cancelled, cancelId });
    revision++;
    return log.length - 1;
  }

  function cancel(req: Extract<BoardRequest, { type: "cancel" }>): BoardResponse {
    if (req.epoch !== epoch) return fail("stale_epoch", `This cancel is from epoch ${req.epoch}; the board is on epoch ${epoch}.`);
    if (!sameScope(currentScope, req.scope)) return fail("invalid_request", "The cancellation belongs to another speech generation.");
    let done = cancels.get(req.cancelId);
    if (done && (done.through !== req.through || !sameScope(done.scope, req.scope))) return fail("invalid_request", `Cancel "${req.cancelId}" belongs to another request.`);
    if (!done) {
      done = { through: req.through, scope: { ...req.scope }, at: cancelStaged(req.scope, req.through, req.cancelId) };
      cancels.set(req.cancelId, done);
    }
    return { ok: true, type: "cancel", cancelId: req.cancelId, at: done.at, ...status() };
  }

  function reset(req: Extract<BoardRequest, { type: "reset" }>): BoardResponse {
    if (req.epoch === epoch && req.senderId === epochSender) return { ok: true, type: "reset", ...status() };
    if (req.epoch <= epoch) return fail("stale_epoch", `The board is already on epoch ${epoch}.`);
    if (req.observedEpoch !== epoch) return fail("stale_epoch", `The board moved to epoch ${epoch} after epoch ${req.observedEpoch} was read.`);
    if (currentScope ? !req.scope || !sameScope(currentScope, req.scope) : req.scope !== null)
      return fail("invalid_request", "The reconnect observed another speech plan.");
    const events = req.snapshot.events;
    if (events.length < log.length) return fail("behind", `The board log has ${log.length} events; this reset has ${events.length}.`);
    const differs = log.findIndex((e, i) => canonical(e) !== canonical(events[i]));
    if (differs >= 0) return fail("conflict", `Event ${differs} of this reset differs from the board log.`);
    const scene = restoreScene(req.snapshot, options);
    if (!scene) return fail("invalid_request", "The snapshot does not replay on an empty board.");
    epoch = req.epoch;
    epochSender = req.senderId;
    revision = 0;
    shown = scene;
    log = [...log, ...events.slice(log.length)];
    if (req.scope) cancelStaged(req.scope);
    currentScope = null;
    staged = [];
    states = new Map();
    decided = new Map();
    cancels = new Map();
    nextSequence = 1;
    stoppedUtterances.clear();
    return { ok: true, type: "reset", ...status() };
  }

  function logPage(since: number, part: number): BoardResponse {
    const out: BoardEvent[] = [];
    let bytes = STATUS_FRAME_BYTES;
    for (const e of log.slice(since)) {
      const size = byteSize(e);
      bytes += size + (out.length > 0 ? 1 : 0);
      if (size > WHOLE_EVENT_BYTES || bytes > MAX_BATCH_BYTES) break;
      out.push(e);
    }
    if (out.length > 0 || since >= log.length) return part === 0 ? { ok: true, type: "status", log: out, ...status() } : fail("invalid_request", `Event ${since} does not travel in parts.`);
    const event = log[since];
    let cut = partsOf.get(event);
    if (!cut) {
      const text = JSON.stringify(event);
      cut = { parts: eventParts(text), digest: digest(text) };
      partsOf.set(event, cut);
    }
    if (part >= cut.parts.length) return fail("invalid_request", `Event ${since} has ${cut.parts.length} parts.`);
    return { ok: true, type: "status", log: [], part: { index: part, count: cut.parts.length, digest: cut.digest, data: cut.parts[part] }, ...status() };
  }

  const release = (batchId: string, scope: SpeechScope): Released[] => {
    if (!isScope(scope) || !sameScope(currentScope, scope) || !sameScope(decided.get(batchId)?.scope, scope)) return [];
    const upTo = staged.findIndex((s) => s.batchId === batchId);
    if (upTo < 0) return [];
    const out: Released[] = [];
    for (const s of staged.splice(0, upTo + 1)) {
      shown = s.result.scene;
      states.set(s.batchId, "shown");
      append({ kind: "batch", batchId: s.batchId, commands: s.commands });
      out.push({ batchId: s.batchId, utteranceId: s.utteranceId, drawn: s.result.drawn, erased: s.result.erased, notices: s.result.notices });
    }
    return out;
  };

  return {
    handle(raw) {
      const req = parseRequest(raw);
      if (!req) return fail("invalid_request", "The request is not a board request.");
      if (req.sessionId !== options.sessionId) return fail("wrong_session", "This board belongs to another call.");
      switch (req.type) {
        case "apply":
          return byteSize(raw) > MAX_BATCH_BYTES ? fail("too_large", `A batch takes at most ${MAX_BATCH_BYTES} bytes.`, { batchId: req.batchId }) : apply(req);
        case "reset":
          return reset(req);
        case "stop": {
          if (req.epoch !== epoch) return fail("stale_epoch", "The interruption belongs to an older board connection.");
          if (currentScope && !sameScope(currentScope, req.scope) && (req.scope.generation <= currentScope.generation || staged.length > 0))
            return fail("invalid_request", "The interruption belongs to another speech generation.");
          currentScope = { ...req.scope };
          stoppedUtterances.add(scopeKey(req.scope));
          cancelStaged(req.scope);
          return { ok: true, type: "stop", ...status() };
        }
        case "release": {
          if (req.epoch !== epoch) return fail("stale_epoch", "The speech belongs to an older board connection.");
          if (!sameScope(currentScope, req.scope) || !sameScope(decided.get(req.batchId)?.scope, req.scope)) return fail("invalid_request", "The release belongs to another speech generation.");
          const state = states.get(req.batchId);
          if (!state) return fail("invalid_request", "The speech names an unknown batch.");
          release(req.batchId, req.scope);
          return { ok: true, type: "release", batchId: req.batchId, state: states.get(req.batchId)!, ...status() };
        }
        case "cancel":
          return cancel(req);
        case "status":
          return logPage(req.since, req.part ?? 0);
      }
    },
    scene: () => shown,
    snapshot: () => structuredClone({ events: log }),
    epoch: () => epoch,
    scope: () => currentScope ? { ...currentScope } : null,
    staged: () => staged.map(({ batchId, utteranceId }) => ({ batchId, utteranceId })),
    release,
    presented(batchId) {
      if (states.get(batchId) !== "shown") return;
      states.set(batchId, "presented");
      append({ kind: "presented", batchId });
    },
    takePen(scope) {
      if (currentScope ? !scope || !isScope(scope) || !sameScope(currentScope, scope) : scope !== null) return { cancelled: [] };
      if (pen === "child") return { cancelled: [] };
      const at = scope ? cancelStaged(scope) : null;
      pen = "child";
      revision++;
      const event = at === null ? undefined : log[at];
      return { cancelled: event?.kind === "cancelled" ? event.batchIds : [] };
    },
    givePen() {
      if (pen === "maya") return;
      pen = "maya";
      revision++;
    },
    addInk(ink) {
      if (pen !== "child") return { ok: false, reason: "Take the pen first." };
      const event: BoardEvent = { kind: "ink", page: ink.page, stroke: ink.stroke, boardWidth: ink.boardWidth };
      if (!isEvent(event)) return { ok: false, reason: "The stroke is not a stroke the board can keep." };
      try {
        const added = addChildInk(shown, ink);
        shown = added.scene;
        append(event);
        revision++;
        return { ok: true, id: added.id };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : "The stroke is not on the board." };
      }
    },
  };
}

export function restoreScene(snapshot: BoardSnapshot, options: SceneOptions = {}): Scene | null {
  let scene = createScene(options);
  for (const e of snapshot.events) {
    if (e.kind === "batch") {
      const r = applyBatch(scene, { transactionId: e.batchId, commands: e.commands });
      if (!r.ok) return null;
      scene = r.scene;
    } else if (e.kind === "ink") {
      try {
        scene = addChildInk(scene, e).scene;
      } catch {
        return null;
      }
    }
  }
  return scene;
}

export type SenderFailure = { ok: false; code: ProtocolCode | "unreachable" | "superseded"; reason: string; refusal?: Refusal };
export type SendResult = { ok: true; batchId: string; state: BatchState } | SenderFailure;

export interface BoardSender {
  connect(): Promise<{ ok: true } | SenderFailure>;
  useTransport(transport: BoardTransport): void;
  snapshot(): BoardSnapshot;
  send(batch: Batch, options: { utteranceId?: string; scope: SpeechScope }): Promise<SendResult>;
  release(batchId: string, scope: SpeechScope): Promise<SendResult>;
  interrupt(scope: SpeechScope): Promise<{ ok: true } | SenderFailure>;
  cancel(scope: SpeechScope): Promise<{ ok: true; cancelled: string[] } | SenderFailure>;
  sync(): Promise<boolean>;
  batchState(batchId: string): BatchState | undefined;
  pen(): PenHolder;
  epoch(): number;
}

const UNREACHABLE = { ok: false, code: "unreachable", reason: "The child's board did not answer." } as const;
const SUPERSEDED = { ok: false, code: "superseded", reason: "Another sender has the board now." } as const;
const WRONG_ANSWER = { ok: false, code: "invalid_request", reason: "The receiver answered another request." } as const;
const MAX_CONNECT_TRIES = 5;

type StatusAnswer = Extract<BoardResponse, { ok: true; type: "status" }>;

export function createBoardSender(options: { sessionId: string; senderId: string; transport: BoardTransport; retries?: number; snapshot?: BoardSnapshot }): BoardSender {
  const { sessionId, senderId } = options;
  let transport = options.transport;
  const retries = options.retries ?? 2;
  let epoch = 0;
  let claimed = 0;
  let pending: { epoch: number; observedEpoch: number } | null = null;
  let connected = false;
  let stopped = false;
  let sequence = 1;
  let cancels = 0;
  let revision = 0;
  let pen: PenHolder = "maya";
  const log: BoardEvent[] = [];
  const states = new Map<string, BatchState>();

  function record(events: BoardEvent[]) {
    for (const e of events) {
      log.push(e);
      if (e.kind === "batch") states.set(e.batchId, "shown");
      else if (e.kind === "presented") states.set(e.batchId, "presented");
      else if (e.kind === "cancelled") for (const id of e.batchIds) states.set(id, "cancelled");
    }
  }
  record(options.snapshot?.events ?? []);

  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(op: () => Promise<T>): Promise<T> {
    const run = queue.then(op);
    queue = run.catch(() => undefined);
    return run;
  }

  async function request(req: BoardRequest): Promise<BoardResponse | null> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const r = await transport.call(req);
        pen = r.pen;
        return r;
      } catch {
      }
    }
    connected = false;
    return null;
  }

  function supersede() {
    connected = false;
    stopped = true;
    return SUPERSEDED;
  }

  async function pull(): Promise<StatusAnswer | null> {
    let parts: string[] = [];
    let partDigest = "";
    for (;;) {
      const r = await request(parts.length > 0 ? { type: "status", sessionId, since: log.length, part: parts.length } : { type: "status", sessionId, since: log.length });
      if (!r || !r.ok || r.type !== "status") return null;
      if (r.part) {
        const p = r.part;
        if (p.index !== parts.length || p.index >= p.count || (parts.length > 0 && p.digest !== partDigest)) return null;
        partDigest = p.digest;
        parts.push(p.data);
        if (parts.length < p.count) continue;
        const text = parts.join("");
        parts = [];
        if (digest(text) !== partDigest) return null;
        let event: unknown;
        try {
          event = JSON.parse(text);
        } catch {
          return null;
        }
        if (!isEvent(event)) return null;
        record([event]);
      } else {
        if (parts.length > 0 || !r.log.every(isEvent)) return null;
        if (r.log.length === 0 && log.length < r.logLength) return null;
        record(r.log);
      }
      if (log.length >= r.logLength) {
        if (r.epoch === epoch) revision = r.revision;
        return r;
      }
    }
  }

  async function connect(): Promise<{ ok: true } | SenderFailure> {
    if (stopped) return SUPERSEDED;
    connected = false;
    for (let tries = 0; tries < MAX_CONNECT_TRIES; tries++) {
      const read = await pull();
      if (!read) return UNREACHABLE;
      const seen = read.epoch;
      if (!pending || (seen !== pending.epoch && seen !== pending.observedEpoch)) {
        if (claimed > 0 && seen > claimed) return supersede();
        pending = { epoch: Math.max(claimed, seen) + 1, observedEpoch: seen };
        claimed = pending.epoch;
      }
      const r = await request({ type: "reset", sessionId, senderId, epoch: pending.epoch, observedEpoch: pending.observedEpoch, scope: read.scope, snapshot: { events: [...log] } });
      if (!r) return UNREACHABLE;
      if (!r.ok) {
        if (r.code === "behind") continue;
        if (r.code === "stale_epoch") return supersede();
        return { ok: false, code: r.code, reason: r.reason };
      }
      if (r.type !== "reset") return WRONG_ANSWER;
      pending = null;
      for (const [id, state] of states) if (state === "accepted") states.set(id, "cancelled");
      epoch = r.epoch;
      sequence = 1;
      const synced = await pull();
      if (!synced) return UNREACHABLE;
      if (synced.epoch > epoch) return supersede();
      if (synced.epoch !== epoch) continue;
      connected = true;
      return { ok: true };
    }
    return { ok: false, code: "behind", reason: "The board kept changing while the connect was under way." };
  }

  async function send(batch: Batch, opts: { utteranceId?: string; scope: SpeechScope }): Promise<SendResult> {
    if (stopped) return SUPERSEDED;
    if (!connected) return UNREACHABLE;
    const req: BoardRequest = { type: "apply", sessionId, epoch, sequence, baseRevision: revision, batchId: batch.transactionId, utteranceId: opts.utteranceId ?? opts.scope.utteranceId, scope: opts.scope, commands: [...batch.commands] };
    if (byteSize(req) > MAX_BATCH_BYTES) return { ok: false, code: "too_large", reason: `A batch takes at most ${MAX_BATCH_BYTES} bytes: split it.` };
    const r = await request(req);
    if (!r) return UNREACHABLE;
    if (r.ok || r.code === "refused") sequence++;
    if (!r.ok) return { ok: false, code: r.code, reason: r.reason, refusal: r.refusal };
    if (r.type !== "apply") return WRONG_ANSWER;
    if (r.state === "accepted") revision = r.revision;
    if (r.state !== "accepted" || !states.has(r.batchId)) states.set(r.batchId, r.state);
    return { ok: true, batchId: r.batchId, state: r.state };
  }

  async function cancel(scope: SpeechScope): Promise<{ ok: true; cancelled: string[] } | SenderFailure> {
    if (stopped) return SUPERSEDED;
    if (!connected) return UNREACHABLE;
    const cancelId = `cancel-${++cancels}`;
    const r = await request({ type: "cancel", sessionId, epoch, cancelId, through: sequence - 1, scope });
    if (!r) return UNREACHABLE;
    if (!r.ok) return { ok: false, code: r.code, reason: r.reason };
    if (r.type !== "cancel" || r.cancelId !== cancelId) return WRONG_ANSWER;
    if (!(await pull())) return UNREACHABLE;
    if (r.at === null) return { ok: true, cancelled: [] };
    const event = log[r.at];
    if (event?.kind !== "cancelled" || event.cancelId !== cancelId) return WRONG_ANSWER;
    return { ok: true, cancelled: [...event.batchIds] };
  }

  return {
    connect: () => serial(connect),
    send: (batch, opts) => serial(() => send(batch, opts)),
    interrupt: async (scope) => {
      if (stopped) return SUPERSEDED;
      if (!connected) return UNREACHABLE;
      const r = await request({ type: "stop", sessionId, epoch, scope });
      if (!r) return UNREACHABLE;
      if (!r.ok) return { ok: false, code: r.code, reason: r.reason };
      return r.type === "stop" ? { ok: true } : WRONG_ANSWER;
    },
    release: (batchId, scope) => serial(async () => {
      if (stopped) return SUPERSEDED;
      if (!connected) return UNREACHABLE;
      const r = await request({ type: "release", sessionId, epoch, batchId, scope });
      if (!r) return UNREACHABLE;
      if (!r.ok) return { ok: false, code: r.code, reason: r.reason };
      if (r.type !== "release" || r.batchId !== batchId) return WRONG_ANSWER;
      if (!(await pull())) return UNREACHABLE;
      return { ok: true, batchId, state: r.state };
    }),
    cancel: scope => serial(() => cancel(scope)),
    sync: () => serial(async () => (await pull()) !== null),
    useTransport(next) {
      transport = next;
    },
    snapshot: () => ({ events: [...log] }),
    batchState: (batchId) => states.get(batchId),
    pen: () => pen,
    epoch: () => epoch,
  };
}
