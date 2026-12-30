import { formatInZone, monthOf, PACIFIC_ZONE, weekOf, type FamilyZone } from "@/lib/family-time";
import { createBudget, type CallBudget, type Handle } from "@/lib/maya-spend-block";

export const MICROS_PER_CAD = 1_000_000;
export const WEEK_CAD = 10;
export const WEEK_MICROS = WEEK_CAD * MICROS_PER_CAD;
export const NOTICE_SHARE = 0.8;
export const DEFAULT_USD_TO_CAD = 1.4;
export const DEFAULT_MONTHLY_ALERT_CAD = 400;
export const RESERVATION_TTL_MS = 10 * 60_000;
export const SPEND_MONTH_ZONE: FamilyZone = PACIFIC_ZONE;

export const RESERVE_USD = { model: 0.15, review: 0.02, note: 0.05, profile: 0.3 } as const;
export const VOICE_BLOCK_MS = 60_000;
export const VOICE_RENEW_EARLY_MS = 20_000;
export const VOICE_METER_TICK_MS = 10_000;
export const DEFAULT_STT_USD_PER_MINUTE = 0.01;
export const DEFAULT_VOICE_USD_PER_1K_CHARS = 0.03;

export type SpendWhat = "model" | "review" | "note" | "profile" | "speech_to_text" | "voice";
export type SpendState = "open" | "week_used" | "paused";

export interface SpendConfig {
  usdToCad: number;
  monthlyAlertMicros: number;
  sttUsdPerMinute: number;
  voiceUsdPer1kChars: number;
}

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value?.trim());
  return value?.trim() && Number.isFinite(n) && n > 0 ? n : fallback;
};

export function spendConfig(env: Readonly<Record<string, string | undefined>> = process.env): SpendConfig {
  return {
    usdToCad: positive(env.MAYA_USD_TO_CAD, DEFAULT_USD_TO_CAD),
    monthlyAlertMicros: Math.round(positive(env.MAYA_MONTHLY_ALERT_CAD, DEFAULT_MONTHLY_ALERT_CAD) * MICROS_PER_CAD),
    sttUsdPerMinute: positive(env.MAYA_STT_USD_PER_MINUTE, DEFAULT_STT_USD_PER_MINUTE),
    voiceUsdPer1kChars: positive(env.MAYA_VOICE_USD_PER_1K_CHARS, DEFAULT_VOICE_USD_PER_1K_CHARS),
  };
}

export const usdToMicros = (usd: number, config: Pick<SpendConfig, "usdToCad">): number => Math.max(0, Math.ceil(usd * config.usdToCad * MICROS_PER_CAD - 1e-6));

export type Charge = { kind: "child"; parentId: string; childId: string } | { kind: "global"; parentId: string | null; childId: string | null };

export interface SpendCall {
  id: string;
  kind: string;
  parentId: string;
  childId: string;
  budgetKey?: string;
}

export function chargeOf(call: Pick<SpendCall, "kind" | "parentId" | "childId">): Charge {
  return call.kind === "admin_test" ? { kind: "global", parentId: call.parentId, childId: call.childId } : { kind: "child", parentId: call.parentId, childId: call.childId };
}

export interface ReserveRequest {
  id: string;
  charge: Charge["kind"];
  parentId: string | null;
  childId: string | null;
  callId: string | null;
  what: SpendWhat;
  micros: number;
  week: string | null;
  weekMicros: number;
  month: string;
  force: boolean;
}

export interface SpendStore {
  reserve(r: ReserveRequest): Promise<{ ok: true; monthMicros: number } | { ok: false; over: "week" }>;
  settle(id: string, micros: number | null): Promise<string | null>;
  used(q: { childId: string | null; week: string | null; month: string }): Promise<{ week: number; month: number }>;
  claimAlert(month: string): Promise<boolean>;
}

export type Reservation = { ok: true } | { ok: false; state: "week_used" | "paused" };

export interface WeekSpend {
  usedMicros: number;
  weekMicros: number;
  state: SpendState;
  notice: boolean;
  resetsAt: number;
  zone: FamilyZone;
}

export interface SpendLedger {
  readonly config: SpendConfig;
  reserve(input: { id: string; charge: Charge; callId?: string | null; budgetKey?: string; what: SpendWhat; micros: number; force?: boolean }): Promise<Reservation>;
  canSend(id: string): boolean;
  settle(id: string, micros: number | null): Promise<void>;
  settleUsd(id: string, usd: number | null): Promise<void>;
  state(charge: Charge): Promise<SpendState>;
  block(input: { charge: Charge; callId: string; budgetKey?: string; newId: () => string }): CallBudget;
  week(input: { parentId: string; childId: string }): Promise<WeekSpend>;
}

export interface SpendSeams {
  store: SpendStore;
  clock: () => number;
  config: SpendConfig;
  zone(parentId: string): Promise<FamilyZone>;
  alert?(month: string): Promise<void>;
}

export function createSpendLedger(seams: SpendSeams): SpendLedger {
  const { store, clock, config } = seams;
  const room = usdToMicros(RESERVE_USD.model, config);
  const month = () => monthOf(clock(), SPEND_MONTH_ZONE).start;
  const told = new Set<string>();

  async function alertOnce(m: string) {
    if (!seams.alert || told.has(m)) return;
    told.add(m);
    try {
      if (await store.claimAlert(m)) await seams.alert(m);
    } catch (e) {
      console.error("[maya spend] monthly alert failed", e instanceof Error ? e.message : String(e));
    }
  }

  async function periods(charge: Charge) {
    if (charge.kind !== "child") return { week: null, resetsAt: null, zone: null, month: month() };
    const zone = await seams.zone(charge.parentId);
    const w = weekOf(clock(), zone);
    return { week: w.start, resetsAt: w.resetsAt, zone, month: month() };
  }

  async function stateOf(charge: Charge): Promise<SpendState> {
    const p = await periods(charge);
    const used = await store.used({ childId: charge.kind === "child" ? charge.childId : null, week: p.week, month: p.month });
    return charge.kind === "child" && used.week + room > WEEK_MICROS ? "week_used" : "open";
  }

  async function settled(id: string, micros: number | null) {
    const m = await store.settle(id, micros);
    if (!m || !seams.alert || told.has(m)) return;
    try {
      if ((await store.used({ childId: null, week: null, month: m })).month >= config.monthlyAlertMicros) await alertOnce(m);
    } catch (e) {
      console.error("[maya spend] the month's total could not be read after a settle", e instanceof Error ? e.message : String(e));
    }
  }

  async function write({ id, charge, callId, what, micros, force }: { id: string; charge: Charge; callId: string | null; what: SpendWhat; micros: number; force: boolean }): Promise<Reservation> {
    const p = await periods(charge);
      const r = await store.reserve({
        id, charge: charge.kind, parentId: charge.parentId, childId: charge.childId, callId, what, micros,
        week: p.week, weekMicros: WEEK_MICROS, month: p.month, force,
      });
    if (!r.ok) return { ok: false, state: "week_used" };
    if (r.monthMicros >= config.monthlyAlertMicros) await alertOnce(p.month);
    return { ok: true };
  }

  const sameCharge = (a: Charge, b: Charge) => a.kind === b.kind && a.parentId === b.parentId && a.childId === b.childId;
  const budgets = new Map<string, { charge: Charge; budgetKey?: string; budget: CallBudget }>();
  const fromBlock = new Map<string, { budget: CallBudget; handle: Handle }>();

  const ledger: SpendLedger = {
    config,
    async reserve({ id, charge, callId = null, budgetKey, what, micros, force = false }) {
      if (!Number.isSafeInteger(micros) || micros < 0) throw new Error("maya spend: a reservation is whole micro-units");
      if (fromBlock.has(id)) return { ok: true };
      const held = !force && callId !== null && (what === "model" || what === "review") ? budgets.get(callId) : undefined;
      if (held && (!sameCharge(held.charge, charge) || budgetKey !== held.budgetKey)) return { ok: false, state: "paused" };
      if (!force && budgetKey !== undefined && !held && (what === "model" || what === "review")) return { ok: false, state: "paused" };
      if (held && sameCharge(held.charge, charge)) {
        const { budget } = held;
        const kind = what === "review" ? "review" : "model";
        let handle = (kind === "model" ? budget.claim(micros) : null) ?? budget.take(kind, micros);
        let state: SpendState = "open";
        if (!handle) {
          state = await budget.ensure();
          handle = state === "open" ? budget.take(kind, micros) : null;
        }
        if (!handle) return { ok: false, state: state === "open" ? "week_used" : state };
        fromBlock.set(id, { budget, handle });
        return { ok: true };
      }
      return write({ id, charge, callId, what, micros, force });
    },
    canSend(id) {
      const attempt = fromBlock.get(id);
      return !attempt || attempt.budget.canSend(attempt.handle);
    },
    settle(id, micros) {
      const b = fromBlock.get(id);
      if (b) {
        fromBlock.delete(id);
        b.budget.finish(b.handle, micros);
        return Promise.resolve();
      }
      return settled(id, micros === null ? null : Math.max(0, Math.ceil(micros)));
    },
    settleUsd(id, usd) {
      const b = fromBlock.get(id);
      if (b) {
        fromBlock.delete(id);
        b.budget.finish(b.handle, usd === null ? null : usdToMicros(usd, config));
        return Promise.resolve();
      }
      return settled(id, usd === null ? null : usdToMicros(usd, config));
    },
    block({ charge, callId, budgetKey, newId }) {
      const known = budgets.get(callId);
      if (known && known.budgetKey === budgetKey && sameCharge(known.charge, charge)) return known.budget;
      void known?.budget.stop();
      const budget = createBudget({
        modelMicros: room, reviewMicros: usdToMicros(RESERVE_USD.review, config), usdToMicros: (usd) => usdToMicros(usd, config), clock, newId,
        reserve: (id, micros) => write({ id, charge, callId, what: "model", micros, force: false }),
        settle: (id, micros) => settled(id, micros),
      });
      budgets.set(callId, { charge, budgetKey, budget });
      return budget;
    },
    async state(charge) {
      try {
        return await stateOf(charge);
      } catch (e) {
        console.error("[maya spend] the ledger could not be read", e instanceof Error ? e.message : String(e));
        return "paused";
      }
    },
    async week({ parentId, childId }) {
      const charge: Charge = { kind: "child", parentId, childId };
      const p = await periods(charge);
      const used = await store.used({ childId, week: p.week, month: p.month });
      const state: SpendState = used.week + room > WEEK_MICROS ? "week_used" : "open";
      return { usedMicros: used.week, weekMicros: WEEK_MICROS, state, notice: used.week >= NOTICE_SHARE * WEEK_MICROS, resetsAt: p.resetsAt!, zone: p.zone! };
    },
  };
  return ledger;
}

export interface VoiceMeter {
  state(): SpendState | null;
  ensure(options?: { hold?: boolean }): Promise<SpendState>;
  cover(): Promise<boolean>;
  spoken(text: string): Promise<void>;
  stop(): Promise<void>;
}

export interface CallSpend {
  readonly ledger: SpendLedger;
  state(call: SpendCall): Promise<SpendState>;
  budget(call: SpendCall): CallBudget;
  voice(call: SpendCall, usdPerMinute?: number): VoiceMeter;
}

export function callSpend(ledger: SpendLedger, seams: { clock: () => number; newId: () => string }): CallSpend {
  return {
    ledger,
    state: (call) => ledger.state(chargeOf(call)),
    budget: (call) => ledger.block({ charge: chargeOf(call), callId: call.id, budgetKey: call.budgetKey, newId: seams.newId }),
    voice(call, usdPerMinute) {
      const charge = chargeOf(call);
      const perMs = (usdPerMinute ?? ledger.config.sttUsdPerMinute) / 60_000;
      let block: { id: string; from: number | null } | null = null;
      let coveredUntil = 0;
      let refused: "week_used" | "paused" | null = null;
      let needTail = false;
      let stopped = false;
      const counting = new Set<Promise<void>>();
      let queue: Promise<unknown> = Promise.resolve();
      const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
        const next = queue.then(work);
        queue = next.catch(() => {});
        return next;
      };
      const close = async (at: number) => {
        if (!block) return;
        const b = block;
        block = null;
        await ledger.settleUsd(b.id, b.from === null ? 0 : Math.max(0, at - b.from) * perMs);
      };
      const micros = usdToMicros(VOICE_BLOCK_MS * perMs, ledger.config);
      const settle = async (before: { id: string; from: number | null }, now: number) => {
        try { await ledger.settleUsd(before.id, before.from === null ? 0 : Math.max(0, now - before.from) * perMs); }
        catch (e) { console.error("[maya spend] speech-to-text not settled", call.id, e instanceof Error ? e.message : String(e)); }
      };
      const tail = async (now: number): Promise<boolean> => {
        try {
          const before = block;
          const id = seams.newId();
          if (!(await ledger.reserve({ id, charge, callId: call.id, what: "speech_to_text", micros, force: true })).ok) return false;
          if (stopped || block !== before) { await ledger.settleUsd(id, 0); return covered(now); }
          block = { id, from: now };
          if (before) await settle(before, now);
          return true;
        } catch (e) {
          console.error("[maya spend] speech-to-text not counted", call.id, e instanceof Error ? e.message : String(e));
          return false;
        }
      };
      const covered = (now: number) => block !== null && block.from !== null && now < block.from + VOICE_BLOCK_MS - VOICE_RENEW_EARLY_MS;
      return {
        state: () => stopped ? "paused" : refused ?? (seams.clock() < coveredUntil ? "open" : null),
        ensure: (options) => inOrder(async (): Promise<SpendState> => {
          const hold = options?.hold === true;
          if (refused) {
            if (!hold && !stopped && needTail) {
              needTail = false;
              if (!covered(seams.clock())) await tail(seams.clock());
            }
            return refused;
          }
          if (stopped) return "open";
          const now = seams.clock();
          if (block && block.from === null) {
            if (!hold) {
              block.from = now;
              coveredUntil = now + VOICE_BLOCK_MS;
            }
            return "open";
          }
          if (covered(now)) return "open";
          try {
            const id = seams.newId();
            const before = block;
            const r = await ledger.reserve({ id, charge, callId: call.id, what: "speech_to_text", micros });
            if (!r.ok) {
              refused = r.state;
              if (hold) needTail = true;
              else if (!covered(seams.clock())) await tail(seams.clock());
              return refused;
            }
            if (block !== before) {
              await ledger.settleUsd(id, 0);
              return "open";
            }
            block = { id, from: hold ? null : now };
            if (!hold) coveredUntil = now + VOICE_BLOCK_MS;
            if (before) await settle(before, now);
            return "open";
          } catch (e) {
            console.error("[maya spend] speech-to-text not reserved", call.id, e instanceof Error ? e.message : String(e));
            refused = "paused";
            if (hold) needTail = true;
            else if (!covered(seams.clock())) await tail(seams.clock());
            return "paused";
          }
        }),
        async cover() {
          const now = seams.clock();
          return !stopped && (covered(now) || await tail(now));
        },
        spoken(text) {
          const usd = (text.length / 1000) * ledger.config.voiceUsdPer1kChars;
          if (usd === 0) return Promise.resolve();
          const id = seams.newId();
          const work = (async () => {
            try {
              const r = await ledger.reserve({ id, charge, callId: call.id, what: "voice", micros: usdToMicros(usd, ledger.config), force: true });
              if (r.ok) await ledger.settleUsd(id, usd);
            } catch (e) {
              console.error("[maya spend] voice not counted", call.id, e instanceof Error ? e.message : String(e));
            }
          })();
          counting.add(work);
          void work.finally(() => counting.delete(work));
          return work;
        },
        stop: () => inOrder(async () => {
          stopped = true;
          try {
            await close(seams.clock());
          } catch (e) {
            console.error("[maya spend] speech-to-text not settled", call.id, e instanceof Error ? e.message : String(e));
          }
          await Promise.all(counting);
        }),
      };
    },
  };
}

export async function recordLocalSpend(ledger: SpendLedger, usd: number, id: string): Promise<void> {
  if (!(usd > 0)) return;
  const r = await ledger.reserve({ id, charge: { kind: "global", parentId: null, childId: null }, what: "model", micros: usdToMicros(usd, ledger.config), force: true });
  if (r.ok) await ledger.settleUsd(id, usd);
}

export const SPEND_CLOSE: Record<Exclude<SpendState, "open">, { line: string; detail: string }> = {
  week_used: { line: "That's all our time for this week. You worked hard today. See you next week!", detail: "Maya's time for this week was used up" },
  paused: { line: "I have to stop here for now. You worked hard today. Bye for now!", detail: "Maya could not check her time" },
};

export const spendCloseOf = (detail: string): Exclude<SpendState, "open"> | null =>
  detail === SPEND_CLOSE.week_used.detail ? "week_used" : detail === SPEND_CLOSE.paused.detail ? "paused" : null;

export const PAUSED_LINE = "Maya is taking a short break. There's no extra charge.";

export function childSpendLine(state: SpendState, resetsAt: number, zone: FamilyZone): string | null {
  if (state === "paused") return PAUSED_LINE;
  if (state === "week_used") return `You've used Maya's time for this week. She'll be back on ${formatInZone(resetsAt, zone, { weekday: "long" })}.`;
  return null;
}

export function parentSpendLine(w: Pick<WeekSpend, "state" | "notice" | "resetsAt" | "zone">, name: string): string | null {
  const day = formatInZone(w.resetsAt, w.zone, { weekday: "long", month: "long", day: "numeric" });
  if (w.state === "paused") return PAUSED_LINE;
  if (w.state === "week_used") return `Maya's weekly time is used up. It resets on ${day}. There's no extra charge.`;
  if (w.notice) return `${name} has used most of Maya's time for this week. It resets on ${day}. There's no extra charge.`;
  return null;
}
