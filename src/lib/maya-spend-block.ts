import type { SpendState } from "@/lib/maya-spend";

export const BLOCK_ATTEMPTS = 4;
export const BLOCK_RENEW_MS = 7 * 60_000;
export const BLOCK_RETIRE_MS = 8 * 60_000;
export const SPECULATIVE_PER_TURN = 3;
export const SPECULATIVE_KEEP = 2;
export const BLOCK_DRAIN_MS = 15_000;

export type BlockKind = "model" | "speculative" | "review";

export interface Handle {
  readonly kind: BlockKind;
  readonly micros: number;
}

export interface BlockSeam {
  take(kind: "model" | "speculative"): Handle | null;
  settle(handle: Handle, usd: number | null, how?: { used?: boolean }): void;
  giveBack(handle: Handle): void;
}

export interface BlockTotals {
  model: number;
  speculative: number;
  speculativeUsed: number;
  review: number;
}

export interface CallBudget {
  readonly seam: BlockSeam;
  open(): Promise<void>;
  newTurn(): void;
  admit(need: 1 | 2): Handle | null;
  release(handle: Handle): void;
  take(kind: BlockKind, micros?: number): Handle | null;
  claim(micros: number): Handle | null;
  canSend(handle: Handle): boolean;
  finish(handle: Handle, micros: number | null, how?: { used?: boolean }): void;
  attempts(): number;
  ensure(): Promise<SpendState>;
  tick(): void;
  stop(): Promise<void>;
  drained(): Promise<void>;
  totals(): BlockTotals;
}

export interface BudgetSeams {
  modelMicros: number;
  reviewMicros: number;
  usdToMicros(usd: number): number;
  clock(): number;
  newId(): string;
  reserve(id: string, micros: number): Promise<{ ok: true } | { ok: false }>;
  settle(id: string, micros: number): Promise<void>;
}

interface Block {
  id: string;
  reserved: number;
  spent: number;
  open: number;
  at: number;
  retired: boolean;
  settled: boolean;
}

interface Ticket extends Handle {
  block: Block;
  done: boolean;
}

export function createBudget(seams: BudgetSeams): CallBudget {
  const m = seams.modelMicros;
  const blocks: Block[] = [];
  const pending: Ticket[] = [];
  const totals: BlockTotals = { model: 0, speculative: 0, speculativeUsed: 0, review: 0 };
  const settles = new Set<Promise<void>>();
  let refilling: Promise<void> | null = null;
  let refused: Exclude<SpendState, "open"> | null = null;
  let stopped = false;
  let speculated = 0;

  const freeOf = (b: Block) => Math.max(0, b.reserved - b.spent);
  const active = () => blocks.filter((b) => !b.retired);
  const attempts = () => active().reduce((n, b) => n + Math.floor(freeOf(b) / m), 0);

  function settleIfDone(b: Block) {
    if (!b.retired || b.open > 0 || b.settled) return;
    b.settled = true;
    const p = seams.settle(b.id, b.spent).then(() => {
      refused = null;
    }, (e: unknown) => {
      console.error("[maya spend] a block not settled", b.id, e instanceof Error ? e.message : String(e));
    });
    settles.add(p);
    void p.finally(() => { settles.delete(p); wake(); });
  }

  const drainers = new Set<() => void>();
  function wake() {
    if (stopped && !refilling && settles.size === 0 && blocks.every((b) => b.settled)) for (const done of [...drainers]) done();
  }

  function retire(b: Block) {
    b.retired = true;
    for (const t of [...pending]) if (t.block === b) finish(t, 0);
    settleIfDone(b);
  }

  function age() {
    const now = seams.clock();
    for (const b of active()) if (now - b.at >= BLOCK_RETIRE_MS) retire(b);
  }

  async function refill() {
    try {
      for (const n of [BLOCK_ATTEMPTS, 1]) {
        const id = seams.newId();
        const at = seams.clock();
        const r = await seams.reserve(id, n * m);
        if (!r.ok) continue;
        const b: Block = { id, reserved: n * m, spent: 0, open: 0, at, retired: false, settled: false };
        blocks.push(b);
        if (stopped || seams.clock() - at >= BLOCK_RETIRE_MS) {
          retire(b);
          refused = "paused";
        }
        else for (const o of active()) if (o !== b && o.open === 0 && freeOf(o) < m) retire(o);
        return;
      }
      refused = "week_used";
    } catch (e) {
      console.error("[maya spend] a block could not be reserved", e instanceof Error ? e.message : String(e));
      refused = "paused";
    } finally {
      refilling = null;
      wake();
    }
  }

  function maybeRefill(keep = SPECULATIVE_KEEP) {
    if (stopped || refilling || refused) return;
    const newest = active().at(-1);
    if (attempts() <= keep || !newest || seams.clock() - newest.at >= BLOCK_RENEW_MS) refilling = refill();
  }

  function takeFrom(kind: BlockKind, micros: number): Ticket | null {
    if (stopped) return null;
    age();
    if (kind === "speculative" && (speculated >= SPECULATIVE_PER_TURN || attempts() <= SPECULATIVE_KEEP)) return null;
    const b = active().find((x) => freeOf(x) >= micros);
    if (!b) {
      maybeRefill();
      return null;
    }
    b.spent += micros;
    b.open++;
    const t: Ticket = { kind, micros, block: b, done: false };
    if (kind === "speculative") speculated++;
    maybeRefill(kind === "speculative" ? SPECULATIVE_KEEP : SPECULATIVE_KEEP - 1);
    return t;
  }

  function finish(handle: Handle, micros: number | null, how?: { used?: boolean }) {
    const t = handle as Ticket;
    if (t.done) return;
    t.done = true;
    const i = pending.indexOf(t);
    if (i >= 0) pending.splice(i, 1);
    const cost = micros === null ? t.micros : Math.max(0, Math.ceil(micros));
    t.block.spent += cost - t.micros;
    t.block.open--;
    totals[t.kind] += cost;
    if (t.kind === "speculative" && how?.used) totals.speculativeUsed += cost;
    if (!t.block.retired && t.block.open === 0 && freeOf(t.block) < m && active().at(-1) !== t.block) retire(t.block);
    settleIfDone(t.block);
  }

  const budget: CallBudget = {
    seam: {
      take(kind) {
        if (kind === "model") return budget.claim(m) ?? budget.take("model", m);
        return budget.take("speculative", m);
      },
      settle: (handle, usd, how) => finish(handle, usd === null ? null : seams.usdToMicros(usd), how),
      giveBack: (handle) => finish(handle, 0),
    },
    open() {
      if (blocks.length === 0 && !refilling && !stopped) refilling = refill();
      return refilling ?? Promise.resolve();
    },
    newTurn() {
      speculated = 0;
    },
    admit(need) {
      if (stopped) return null;
      age();
      if (attempts() < need) {
        maybeRefill();
        return null;
      }
      const t = takeFrom("model", m);
      if (t) pending.push(t);
      return t;
    },
    release(handle) {
      if (pending.includes(handle as Ticket)) finish(handle, 0);
    },
    take: (kind, micros = kind === "review" ? seams.reviewMicros : m) => takeFrom(kind, micros),
    claim(micros) {
      if (stopped) return null;
      age();
      const i = pending.findIndex((t) => micros <= t.micros);
      return i < 0 ? null : pending.splice(i, 1)[0];
    },
    canSend(handle) {
      age();
      const t = handle as Ticket;
      return !stopped && !t.done && !t.block.retired;
    },
    finish,
    attempts() {
      age();
      return attempts();
    },
    async ensure() {
      if (!stopped) age();
      if (attempts() >= 1) return "open";
      if (stopped) return refused ?? "week_used";
      for (const b of active()) if (b.open === 0 && freeOf(b) < m) retire(b);
      await Promise.all([...settles]);
      if (!refilling) {
        refused = null;
        maybeRefill();
      }
      await refilling;
      return attempts() >= 1 ? "open" : refused ?? "week_used";
    },
    tick() {
      if (stopped) return;
      age();
      maybeRefill();
    },
    async stop() {
      stopped = true;
      for (const b of blocks) if (!b.retired) retire(b);
      await refilling;
      await Promise.all([...settles]);
    },
    drained: () => new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); drainers.delete(done); resolve(); };
      const timer = setTimeout(done, BLOCK_DRAIN_MS);
      drainers.add(done);
      void budget.stop().then(wake, wake);
    }),
    totals: () => ({ ...totals }),
  };
  return budget;
}
