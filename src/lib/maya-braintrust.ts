// Maya's Braintrust traces (docs/maya-braintrust.md, UNI-301). Off unless BRAINTRUST_API_KEY is set and
// BRAINTRUST_MAYA_ENABLED is 1 or true: then nothing is built, queued or sent. No framework import (no next, no Sentry),
// so the voice worker can bundle it.
//
// One call is one trace: a root `maya.call`, a `maya.turn` per turn, and under a turn the steps (`maya.llm`,
// `maya.code_check`, `maya.talk_review`, `maya.math_review`, `maya.repair`, `maya.fallback`, `maya.parent_note`,
// `maya.error`). Each span becomes one event when it ends. Events wait in a bounded queue (the oldest is dropped when it
// is full, and counted) and are sent later, in the background, with a hard time limit. Nothing here throws, and the
// reply path never waits for it.
import type { AiObserver } from "@/lib/ai-observe";
import type { OpenRouterUsage } from "@/lib/ai-openrouter";
import { braintrustHttpTransport } from "@/lib/maya-braintrust-http";
import { capEvent, scrubTraceText, scrubTraceValue, type ScrubOptions } from "@/lib/maya-braintrust-scrub";

export type MayaSpanName = "maya.call" | "maya.turn" | "maya.llm" | "maya.code_check" | "maya.talk_review" | "maya.math_review" | "maya.repair" | "maya.fallback" | "maya.parent_note" | "maya.error";
export type MayaStepName = Exclude<MayaSpanName, "maya.call" | "maya.turn">;
export type MayaEnvironment = "production" | "preview" | "local";

/** One row of Braintrust's insert API (project logs and experiments share it). */
export interface BraintrustEvent {
  id: string;
  span_id: string;
  root_span_id: string;
  span_parents?: string[];
  created: string;
  span_attributes: { name: string; type: string; log_level?: "info" | "error" };
  input?: unknown;
  output?: unknown;
  expected?: unknown;
  error?: unknown;
  scores?: Record<string, number | null>;
  metadata?: Record<string, unknown>;
  metrics?: Record<string, number>;
  tags?: string[];
}
export type BraintrustTarget = { kind: "project_logs" } | { kind: "experiment"; name: string };
export interface BraintrustTransport {
  insert(target: BraintrustTarget, events: readonly BraintrustEvent[], signal: AbortSignal): Promise<void>;
}

/** What a span may carry. Every value is scrubbed (src/lib/maya-braintrust-scrub.ts) before it is queued. */
export interface SpanData {
  input?: unknown;
  output?: unknown;
  metadata?: Record<string, unknown>;
  metrics?: Record<string, number>;
  /** A failure: only its message is kept, scrubbed and cut. */
  error?: unknown;
}

export interface MayaSpan {
  /** False for the no-op span (tracing off, or this call not sampled). */
  readonly active: boolean;
  readonly spanId: string | null;
  turn(data?: SpanData): MayaSpan;
  step(name: MayaStepName, data?: SpanData): MayaSpan;
  /** Adds to the span's data before it ends. */
  log(data: SpanData): void;
  /** Ends the span and queues its event. A second end does nothing. */
  end(data?: SpanData): void;
}

export interface CallMeta {
  /** Our pseudonymous ids. */
  callId: string;
  childId?: string | null;
  parentId?: string | null;
  /** From the call's own seam (deps.isTestFamily in src/lib/maya-call.ts). */
  isTestFamily: boolean;
  channel?: "voice" | "chat" | "practice";
  /** The child's name, for scrubbing only: it is never sent. */
  childName?: string | readonly string[] | null;
}

export interface MayaTracer {
  readonly enabled: boolean;
  startCall(meta: CallMeta): MayaSpan;
  /**
   * The AI request observer for Maya's features (maya, maya_review, maya_note, maya_speech); every other feature runs
   * untouched. Each request becomes a `maya.llm` span under `parent()` when it gives one, else a root of its own.
   * Never the prompt or the answer: the model, the tokens, the cost, the time and whether it failed.
   */
  aiObserver(parent?: () => MayaSpan | null): AiObserver;
  /** Queues finished records for an experiment (the practice suite). */
  logExperiment(name: string, events: readonly BraintrustEvent[]): void;
  /** Sends what is queued, within the time limit. Never throws. */
  flush(): Promise<void>;
  /** Events dropped: the queue was full, or a send failed or ran out of time. */
  dropped(): number;
}

export interface TracerOptions {
  transport: BraintrustTransport;
  environment: MayaEnvironment;
  sampleRate?: number;
  now?: () => number;
  newId?: () => string;
  random?: () => number;
  maxQueue?: number;
  batchSize?: number;
  /** The hard limit of one flush, in ms. */
  flushTimeoutMs?: number;
  /** How long a queued event waits before the background flush starts, in ms. */
  flushDelayMs?: number;
  /** Configured secret values that must never leave (the keys this process holds). */
  secrets?: readonly string[];
  /** The one diagnostic line, at most once per tracer. */
  log?: (line: string) => void;
  /** Keeps a background flush alive past its request (the web host passes Next.js `after`). */
  retain?: (work: Promise<void>) => void;
}

export const MAYA_FEATURES: ReadonlySet<string> = new Set(["maya", "maya_review", "maya_note", "maya_speech"]);
export const MAX_QUEUE = 1_000;
export const BATCH_SIZE = 100;
export const FLUSH_TIMEOUT_MS = 2_500;
export const FLUSH_DELAY_MS = 1_000;

const SPAN_TYPES: Record<MayaSpanName, string> = {
  "maya.call": "task", "maya.turn": "task", "maya.llm": "llm", "maya.code_check": "function", "maya.talk_review": "review",
  "maya.math_review": "review", "maya.repair": "function", "maya.fallback": "function", "maya.parent_note": "function", "maya.error": "log",
};

const NOOP_SPAN: MayaSpan = {
  active: false, spanId: null,
  turn: () => NOOP_SPAN, step: () => NOOP_SPAN, log: () => {}, end: () => {},
};

const passThrough: AiObserver = (_call, run) => run(() => {});

/** The tracer that does nothing: tracing off. */
export const NOOP_TRACER: MayaTracer = {
  enabled: false,
  startCall: () => NOOP_SPAN,
  aiObserver: () => passThrough,
  logExperiment: () => {},
  flush: async () => {},
  dropped: () => 0,
};

type Env = Readonly<Record<string, string | undefined>>;

export interface BraintrustConfig { apiKey: string; project: string; sampleRate: number; environment: MayaEnvironment }

/** production or preview from Vercel (or the voice worker's MAYA_VOICE_MONITORING), else local. */
export function mayaTraceEnvironment(env: Env): MayaEnvironment {
  const value = env.VERCEL_ENV || env.MAYA_VOICE_MONITORING;
  return value === "production" || value === "preview" ? value : "local";
}

/** The sample rate: a number from 0 to 1; unset or unreadable gives 1. */
export function sampleRateOf(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 1;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1;
}

/** The settings when tracing is on (a key, and BRAINTRUST_MAYA_ENABLED of 1 or true), else null. */
export function braintrustConfig(env: Env): BraintrustConfig | null {
  const apiKey = env.BRAINTRUST_API_KEY?.trim();
  const enabled = env.BRAINTRUST_MAYA_ENABLED?.trim().toLowerCase();
  if (!apiKey || (enabled !== "1" && enabled !== "true")) return null;
  return { apiKey, project: env.BRAINTRUST_PROJECT?.trim() || "maya", sampleRate: sampleRateOf(env.BRAINTRUST_SAMPLE_RATE), environment: mayaTraceEnvironment(env) };
}

/** The tracer for this process: the no-op one unless the settings turn it on. Never throws. */
export function mayaTracerFromEnv(env: Env, extra: Pick<TracerOptions, "retain" | "log" | "secrets"> & { fetch?: typeof fetch } = {}): MayaTracer {
  try {
    const config = braintrustConfig(env);
    if (!config) return NOOP_TRACER;
    const transport = braintrustHttpTransport({ apiKey: config.apiKey, project: config.project, fetch: extra.fetch });
    return createMayaTracer({ transport, environment: config.environment, sampleRate: config.sampleRate, retain: extra.retain, log: extra.log, secrets: [config.apiKey, ...(extra.secrets ?? [])] });
  } catch {
    return NOOP_TRACER;
  }
}

const randomId = () => globalThis.crypto.randomUUID();
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);

interface Queued { target: BraintrustTarget; event: BraintrustEvent }

export function createMayaTracer(options: TracerOptions): MayaTracer {
  const now = options.now ?? Date.now;
  const newId = options.newId ?? randomId;
  const random = options.random ?? Math.random;
  const sampleRate = options.sampleRate ?? 1;
  const maxQueue = Math.max(1, options.maxQueue ?? MAX_QUEUE);
  const batchSize = Math.max(1, options.batchSize ?? BATCH_SIZE);
  const timeoutMs = options.flushTimeoutMs ?? FLUSH_TIMEOUT_MS;
  const delayMs = options.flushDelayMs ?? FLUSH_DELAY_MS;
  const log = options.log ?? ((line: string) => console.warn(line));
  const queue: Queued[] = [];
  let droppedCount = 0;
  let logged = false;
  let flushing: Promise<void> | null = null;
  let scheduled = false;

  const diagnose = (reason: string) => {
    if (logged) return;
    logged = true;
    try { log(`maya.braintrust.send_failed: ${scrubTraceText(reason, { secrets: options.secrets }).slice(0, 200)} (dropped ${droppedCount})`); } catch { /* never the caller's problem */ }
  };

  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    const work = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, queue.length >= batchSize ? 0 : delayMs) as unknown as { unref?: () => void };
      timer.unref?.();
    }).then(() => { scheduled = false; return flush(); });
    try { options.retain?.(work); } catch { /* outside a request: the timer still runs */ }
  }

  function enqueue(item: Queued): void {
    queue.push(item);
    while (queue.length > maxQueue) { queue.shift(); droppedCount++; }
    schedule();
  }

  async function send(target: BraintrustTarget, batch: BraintrustEvent[], deadline: number): Promise<void> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("time is up")); }, Math.max(0, deadline - now()));
    });
    try {
      await Promise.race([options.transport.insert(target, batch, controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function drain(): Promise<void> {
    const deadline = now() + timeoutMs;
    while (queue.length > 0) {
      if (now() >= deadline) { diagnose("time is up"); return; }
      const target = queue[0].target;
      const key = JSON.stringify(target);
      const batch: BraintrustEvent[] = [];
      for (let i = 0; i < queue.length && batch.length < batchSize;) {
        if (JSON.stringify(queue[i].target) === key) batch.push(queue.splice(i, 1)[0].event);
        else i++;
      }
      try {
        await send(target, batch, deadline);
      } catch (e) {
        droppedCount += batch.length;
        diagnose(short(e));
      }
    }
  }

  function flush(): Promise<void> {
    // An event queued while a flush ends is sent by the next one.
    if (flushing) return flushing.then(() => (queue.length > 0 ? flush() : undefined));
    flushing = drain().catch(() => {}).finally(() => { flushing = null; });
    return flushing;
  }

  function makeSpan(name: MayaSpanName, rootId: string | null, parentId: string | null, scrub: ScrubOptions, base: SpanData & { tags?: string[] }): MayaSpan {
    const spanId = newId();
    const root = rootId ?? spanId;
    const start = now();
    const data: Required<Pick<SpanData, "metadata" | "metrics">> & SpanData = { metadata: {}, metrics: {} };
    let ended = false;
    const merge = (d: SpanData | undefined) => {
      if (!d) return;
      if (d.input !== undefined) data.input = d.input;
      if (d.output !== undefined) data.output = d.output;
      if (d.error !== undefined) data.error = d.error;
      if (d.metadata) Object.assign(data.metadata, d.metadata);
      if (d.metrics) Object.assign(data.metrics, d.metrics);
    };
    merge(base);
    const span: MayaSpan = {
      active: true,
      spanId,
      turn: (d) => safe(() => makeSpan("maya.turn", root, spanId, scrub, d ?? {}), NOOP_SPAN),
      step: (step, d) => safe(() => makeSpan(step, root, spanId, scrub, d ?? {}), NOOP_SPAN),
      log: (d) => { safe(() => { if (!ended) merge(d); }, undefined); },
      end: (d) => {
        safe(() => {
          if (ended) return;
          ended = true;
          merge(d);
          const end = now();
          const metrics: Record<string, number> = { start: start / 1000, end: end / 1000 };
          for (const [k, v] of Object.entries(data.metrics)) if (typeof v === "number" && Number.isFinite(v) && k !== "start" && k !== "end") metrics[k] = v;
          const failed = data.error !== undefined && data.error !== null;
          const event: BraintrustEvent = {
            id: spanId, span_id: spanId, root_span_id: root, created: new Date(start).toISOString(),
            span_attributes: { name, type: SPAN_TYPES[name], ...(failed || name === "maya.error" ? { log_level: "error" as const } : {}) },
            metrics,
            metadata: scrubTraceValue(data.metadata, scrub) as Record<string, unknown>,
          };
          if (parentId) event.span_parents = [parentId];
          if (data.input !== undefined) event.input = scrubTraceValue(data.input, scrub);
          if (data.output !== undefined) event.output = scrubTraceValue(data.output, scrub);
          if (failed) event.error = scrubTraceValue(data.error instanceof Error ? data.error.message : data.error, scrub);
          if (base.tags) event.tags = base.tags;
          enqueue({ target: { kind: "project_logs" }, event: capEvent(event as unknown as Record<string, unknown>) as unknown as BraintrustEvent });
        }, undefined);
      },
    };
    return span;
  }

  const rootTags = (isTestFamily: boolean | null) => [options.environment, ...(isTestFamily === true ? ["test_family"] : [])];
  const sampled = () => sampleRate >= 1 || random() < sampleRate;

  return {
    enabled: true,
    startCall(meta) {
      return safe(() => {
        if (!sampled()) return NOOP_SPAN;
        const scrub: ScrubOptions = { childName: meta.childName ?? null, secrets: options.secrets };
        return makeSpan("maya.call", null, null, scrub, {
          metadata: { environment: options.environment, is_test_family: meta.isTestFamily, call_id: meta.callId, child_id: meta.childId ?? null, parent_id: meta.parentId ?? null, channel: meta.channel ?? null },
          tags: rootTags(meta.isTestFamily),
        });
      }, NOOP_SPAN);
    },
    aiObserver(parent) {
      return async (call, run) => {
        if (!MAYA_FEATURES.has(call.feature)) return run(() => {});
        const span = safe(() => {
          const under = parent?.() ?? null;
          if (under?.active) return under.step("maya.llm", { metadata: { feature: call.feature, model: call.model, provider: call.provider } });
          if (!sampled()) return NOOP_SPAN;
          // A request outside a traced call: its own root, with the environment and an unknown test-family mark.
          return makeSpan("maya.llm", null, null, { secrets: options.secrets }, {
            metadata: { environment: options.environment, is_test_family: null, feature: call.feature, model: call.model, provider: call.provider },
            tags: rootTags(null),
          });
        }, NOOP_SPAN);
        let input = 0, output = 0, cost = 0;
        const onUsage = (u: OpenRouterUsage) => {
          input += u.inputTokens ?? 0;
          output += u.outputTokens ?? 0;
          cost += u.costUsd ?? 0;
        };
        const usage = () => ({ prompt_tokens: input, completion_tokens: output, tokens: input + output, cost_usd: cost });
        try {
          const result = await run(onUsage);
          span.end({ metrics: usage() });
          return result;
        } catch (e) {
          // The reason is the client's own short text (a timeout, a refusal, an HTTP status), never the model's output.
          span.end({ metrics: usage(), error: short(e) });
          throw e;
        }
      };
    },
    logExperiment(name, events) {
      safe(() => {
        const scrub: ScrubOptions = { secrets: options.secrets };
        for (const event of events) {
          const clean: BraintrustEvent = { ...event };
          for (const field of ["input", "output", "expected", "error", "metadata"] as const) {
            if (clean[field] !== undefined) (clean as unknown as Record<string, unknown>)[field] = scrubTraceValue(clean[field], scrub);
          }
          enqueue({ target: { kind: "experiment", name }, event: capEvent(clean as unknown as Record<string, unknown>) as unknown as BraintrustEvent });
        }
      }, undefined);
    },
    flush,
    dropped: () => droppedCount,
  };
}

function safe<T>(work: () => T, fallback: T): T {
  try { return work(); } catch { return fallback; }
}
