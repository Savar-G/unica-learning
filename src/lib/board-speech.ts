import type { Batch } from "@/lib/board";
import type { BoardSender, BoardSnapshot } from "@/lib/board-protocol";

export interface BoardCue {
  batch: Batch;
  word: number;
}
export interface SpeechScope {
  readonly utteranceId: string;
  readonly generation: number;
}
export const SPEECH_SCOPE_DATA = "unica.maya.speechScope";
export interface StageRefusal {
  batchId: string;
  code: string | null;
}
export interface StageResult {
  refused: StageRefusal[];
}
export type CueSource = "word" | "sentence";
export interface CueMeasurement {
  utteranceId: string;
  batchId: string;
  source: CueSource;
  audioMs: number;
  // External (Distributed clocks): browser and worker clocks skew across hosts, so subtract only timestamps from the worker clock.
  reachedAt: number;
  acknowledgedAt: number;
  acknowledgementMs: number;
  state: string;
}

export function cueReport(samples: readonly CueMeasurement[]) {
  return (["word", "sentence"] as const).map(source => {
    const rows = samples.filter(s => s.source === source);
    const delays = rows.map(s => s.acknowledgementMs).sort((a, b) => a - b);
    return { source, count: rows.length, shown: rows.filter(s => s.state === "shown" || s.state === "presented").length,
      p50AcknowledgementMs: delays.length ? delays[Math.ceil(delays.length * 0.5) - 1] : null,
      p95AcknowledgementMs: delays.length ? delays[Math.ceil(delays.length * 0.95) - 1] : null };
  });
}

export function createBoardSpeech(options: { sender: BoardSender; now(): number; measure?(sample: CueMeasurement): void; observe?(snapshot: BoardSnapshot): Promise<void> }) {
  const { sender } = options;
  let generation = 0;
  let plannedScope: SpeechScope | null = null;
  let deliveryScope: SpeechScope | null = null;
  let cancellation: ReturnType<BoardSender["interrupt"]> | null = null;
  let retired = false;
  let active: { scope: SpeechScope; id: string; cues: BoardCue[]; timings: { word: number; audioMs: number; source: CueSource; reachedAt?: number }[]; position: number | null; playedAt: number; anchorAt?: number; generation: number } | null = null;
  let observation: Promise<unknown> = Promise.resolve();
  let stagedObservation: Promise<unknown> = Promise.resolve();
  let sending: { scope: SpeechScope; done: Promise<void> } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(op: () => Promise<T>) => { const run = queue.then(op); queue = run.catch(() => {}); return run; };
  const matches = (scope: SpeechScope | null) => !!scope && plannedScope?.utteranceId === scope.utteranceId && plannedScope.generation === scope.generation;
  const owns = (scope: SpeechScope | null) => matches(scope) && !retired;
  const check = (r: { ok: boolean; code?: string }) => { if (!r.ok) throw new Error(`The board did not accept the speech operation (${r.code ?? "unknown"}).`); };
  const release = async () => {
    const a = active;
    if (!a || !owns(a.scope) || a.position === null) return;
    while (a.cues.length && owns(a.scope)) {
      const cue = a.cues[0];
      const timing = a.timings.find(t => t.word >= cue.word && t.audioMs <= (a.position ?? -1));
      if (!timing) break;
      a.cues.shift();
      const reachedAt = timing.reachedAt ?? options.now();
      const result = await sender.release(cue.batch.transactionId, a.scope);
      check(result);
      const acknowledgedAt = options.now();
      await options.observe?.(sender.snapshot());
      if (result.ok) options.measure?.({ utteranceId: a.id, batchId: cue.batch.transactionId, source: timing.source,
        audioMs: timing.audioMs, reachedAt, acknowledgedAt, acknowledgementMs: acknowledgedAt - reachedAt, state: result.state });
    }
  };
  const connect = () => {
    if (plannedScope) return Promise.reject(new Error("Reconnect requires the previous speech scope."));
    generation++;
    observation = Promise.resolve();
    active = null;
    retired = false;
    return serial(async () => {
      check(await sender.connect());
      deliveryScope = null;
      cancellation = null;
      await options.observe?.(sender.snapshot());
    });
  };
  return {
    capture(utteranceId: string): SpeechScope | null {
      return plannedScope?.utteranceId === utteranceId && !retired ? { ...plannedScope } : null;
    },
    owns,
    stage(id: string, cues: readonly BoardCue[]) {
      const gen = ++generation;
      const scope: SpeechScope = { utteranceId: id, generation: gen };
      plannedScope = scope;
      retired = false;
      observation = Promise.resolve();
      active = null;
      const copy = structuredClone([...cues]);
      if (copy.some((c, i) => !Number.isSafeInteger(c.word) || c.word < 1 || (i > 0 && c.word < copy[i - 1].word))) throw new Error("Speech cues must be ordered word positions.");
      let markSent = () => {};
      let failSent: (e: unknown) => void = () => {};
      const done = new Promise<void>((resolve, reject) => { markSent = resolve; failSent = reject; });
      void done.catch(() => {});
      sending = { scope, done };
      let changed = false;
      const refused: StageRefusal[] = [];
      const sent = serial(async () => {
        try {
          if (!owns(scope)) return;
          if (cancellation) check(await cancellation);
          if (!owns(scope)) return;
          if (deliveryScope) { changed = true; check(await sender.cancel(deliveryScope)); }
          if (!owns(scope)) return;
          const plan: NonNullable<typeof active> = { scope, id, cues: copy, timings: [], position: null, playedAt: options.now(), generation: gen };
          active = plan;
          for (const [index, cue] of copy.entries()) {
            if (!owns(scope)) return;
            deliveryScope = scope;
            changed = true;
            const result = await sender.send(cue.batch, { scope });
            if (!result.ok && result.code === "refused") {
              refused.push({ batchId: cue.batch.transactionId, code: result.refusal?.code ?? null });
              for (const rest of copy.slice(index + 1)) refused.push({ batchId: rest.batch.transactionId, code: null });
              plan.cues = copy.slice(0, index);
              return;
            }
            check(result);
          }
        } catch (e) {
          failSent(e);
          throw e;
        } finally {
          markSent();
        }
      });
      const observed = sent.then(async (): Promise<StageResult> => {
        if (changed) await options.observe?.(sender.snapshot());
        return { refused };
      });
      stagedObservation = observed.catch(() => {});
      return observed;
    },
    show(scope: SpeechScope) {
      if (!owns(scope)) return Promise.resolve();
      return serial(async () => {
        const a = active;
        if (!owns(scope) || !a || a.generation !== scope.generation) return;
        const on = a.cues.filter(c => sender.batchState(c.batch.transactionId) === "accepted");
        a.cues = [];
        retired = true;
        active = null;
        const last = on.at(-1);
        if (!last) return;
        check(await sender.release(last.batch.transactionId, a.scope));
        await options.observe?.(sender.snapshot());
      });
    },
    showWith(scope: SpeechScope, batches: readonly Batch[]): Promise<{ shown: boolean; refused: StageRefusal[] }> {
      if (!owns(scope)) return Promise.resolve({ shown: false, refused: [] });
      const copy = structuredClone([...batches]);
      return serial(async () => {
        const a = active;
        if (!owns(scope) || !a || a.generation !== scope.generation) return { shown: false, refused: [] };
        const refused: StageRefusal[] = [];
        let last: Batch | null = null;
        for (const [index, batch] of copy.entries()) {
          if (!owns(scope)) break;
          deliveryScope = scope;
          const result = await sender.send(batch, { scope });
          if (!result.ok && result.code === "refused") {
            refused.push({ batchId: batch.transactionId, code: result.refusal?.code ?? null });
            for (const rest of copy.slice(index + 1)) refused.push({ batchId: rest.transactionId, code: null });
            break;
          }
          check(result);
          last = batch;
        }
        if (last && owns(scope)) check(await sender.release(last.transactionId, scope));
        await options.observe?.(sender.snapshot());
        return { shown: true, refused };
      });
    },
    sent(scope: SpeechScope): Promise<void> {
      return sending && sending.scope.utteranceId === scope.utteranceId && sending.scope.generation === scope.generation ? sending.done : Promise.resolve();
    },
    timing(scope: SpeechScope, word: number, audioMs: number, source: CueSource) {
      if (!owns(scope) || !active || active.generation !== scope.generation || !Number.isFinite(audioMs) || audioMs < 0) return Promise.resolve();
      if (active.timings.some(t => t.word === word && t.audioMs === audioMs && t.source === source)) return Promise.resolve();
      active.timings.push({ word, audioMs, source, ...(active.position !== null && audioMs <= active.position ? { reachedAt: active.anchorAt === undefined ? active.playedAt : active.anchorAt + audioMs } : {}) });
      return serial(release);
    },
    played(scope: SpeechScope, audioMs: number, anchorAt?: number) {
      if (!owns(scope) || !active || active.generation !== scope.generation || !Number.isFinite(audioMs) || audioMs < 0) return Promise.resolve();
      active.anchorAt = anchorAt;
      active.position = Math.max(active.position ?? 0, audioMs);
      active.playedAt = options.now();
      for (const t of active.timings) if (t.reachedAt === undefined && t.audioMs <= active.position) t.reachedAt = anchorAt === undefined ? active.playedAt : anchorAt + t.audioMs;
      return serial(release);
    },
    detach(scope: SpeechScope) {
      if (!owns(scope)) return;
      retired = true;
      active = null;
    },
    interrupt(scope: SpeechScope) {
      if (!owns(scope)) return Promise.resolve();
      retired = true;
      active = null;
      const previous = deliveryScope;
      deliveryScope = scope;
      const stop = () => previous && (previous.generation !== scope.generation || previous.utteranceId !== scope.utteranceId)
        ? sender.interrupt(previous).then(result => { check(result); return sender.interrupt(scope); })
        : sender.interrupt(scope);
      const stopping = cancellation ? cancellation.then(result => { check(result); return stop(); }) : stop();
      cancellation = stopping;
      const observed = stopping.then(async result => {
        check(result);
        await serial(async () => { check({ ok: await sender.sync() }); await options.observe?.(sender.snapshot()); });
      });
      observation = observed;
      void observed.catch(() => {});
      return stopping.then(check);
    },
    connect,
    reconnect(scope: SpeechScope) {
      if (!matches(scope)) return Promise.resolve();
      plannedScope = null;
      return connect();
    },
    settled: async () => { await observation; await queue; await stagedObservation; },
  };
}
export type BoardSpeech = ReturnType<typeof createBoardSpeech>;
export const speechWords = (text: string) => text.match(/\S+/g) ?? [];
export const speechSentences = (text: string) => text.match(/\S[\s\S]*?(?:[.!?](?=\s|$)|$)/g) ?? [];
