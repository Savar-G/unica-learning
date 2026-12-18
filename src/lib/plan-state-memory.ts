import type { PlanReadRows } from "@/lib/card-reconcile";
import { parentPlan, type KnownPlan, type PlanSubscription } from "@/lib/parent-plan";
import { PLAN_READ_KINDS, PLAN_START_READ_KINDS, type PlanOwner, type PlanRead, type PlanStates, type StoredPlanState } from "@/lib/plan-state";

export interface MemoryPlanStart {
  childId: string;
  generation: number;
  state: "open" | "started" | "other" | "refused" | "team_ended";
  finishedAt: number | null;
}

export interface MemoryPlanRow extends StoredPlanState {
  parentId: string;
  childId: string;
  readOrder: number;
}

type Operation = "owner" | "load" | "take" | "save" | "plan";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

export function memoryPlanStates({ cards, subscriptions: initial = {}, now = Date.now, starts = [] }: { cards: PlanOwner[]; subscriptions?: Record<string, PlanSubscription[]>; now?: () => number; starts?: MemoryPlanStart[] }) {
  const rows: MemoryPlanRow[] = [];
  const readAt = new Map<string, number>();
  const triedAt = new Map<string, number>();
  const subscriptions = { ...initial };
  const calls: Record<Operation, number> = { owner: 0, load: 0, take: 0, save: 0, plan: 0 };
  const fail: Partial<Record<Operation, Error>> = {};
  const held = new Map<Operation, { reached: () => void; release: Promise<void> }>();
  let writes = 0;
  let takes = 0;
  const begin = async (operation: Operation) => {
    calls[operation]++;
    await tick();
    if (fail[operation]) throw fail[operation];
  };
  const answer = async <T>(operation: Operation, value: T) => {
    const gate = held.get(operation);
    if (gate) {
      held.delete(operation);
      gate.reached();
      await gate.release;
    }
    return value;
  };

  const seams: PlanStates = {
    store: {
      async ownerOfCustomer(customer) {
        await begin("owner");
        return answer("owner", cards.find((c) => c.customer === customer) ?? null);
      },
      async ownerOfChild({ parentId, childId }) {
        await begin("owner");
        return answer("owner", cards.find((c) => c.childId === childId && c.parentId === parentId) ?? null);
      },
      async load({ parentId, childId }) {
        await begin("load");
        const row = rows.find((r) => r.childId === childId && r.parentId === parentId);
        return answer("load", row ? { plan: row.plan, eventAt: row.eventAt, eventId: row.eventId } : null);
      },
      async takeReadOrder() {
        await begin("take");
        return answer("take", ++takes);
      },
      async save(customer, write) {
        await begin("save");
        const card = cards.find((c) => c.customer === customer);
        if (!card) return answer("save", "no_match" as const);
        const row = rows.find((r) => r.childId === card.childId);
        if (!row) {
          rows.push({ parentId: card.parentId, childId: card.childId, ...write });
          readAt.set(card.childId, now());
          writes++;
          return answer("save", "stored" as const);
        }
        if (write.eventAt === null) return answer("save", "older" as const);
        if (row.eventId === write.eventId) return answer("save", "duplicate" as const);
        if (write.readOrder > row.readOrder) {
          Object.assign(row, write);
          readAt.set(card.childId, now());
          writes++;
          return answer("save", "stored" as const);
        }
        return answer("save", "older" as const);
      },
    },
    provider: {
      async plan(customer): Promise<KnownPlan> {
        await begin("plan");
        return answer("plan", parentPlan(subscriptions[customer] ?? []));
      },
    },
  };

  const DAY = 24 * 60 * 60 * 1000;
  const lookedAt = (childId: string) => Math.max(readAt.get(childId) ?? 0, triedAt.get(childId) ?? 0);
  const byLookedAt = (a: PlanRead, b: PlanRead) => lookedAt(a.childId) - lookedAt(b.childId) || a.childId.localeCompare(b.childId);
  const newestStart = (childId: string) => starts.filter((p) => p.childId === childId).sort((a, b) => b.generation - a.generation)[0];
  const startTriedAt = new Map<string, number>();
  const startTried = (r: PlanRead) => {
    const newest = newestStart(r.childId);
    return newest ? startTriedAt.get(`${r.childId}:${newest.generation}`) : undefined;
  };
  const reads: PlanReadRows = {
    async duePlanReads(limit) {
      await tick();
      const due = rows.flatMap((row): PlanRead[] => {
        const kind = PLAN_READ_KINDS.find((k) => k === row.plan.kind);
        const customer = cards.find((c) => c.childId === row.childId)?.customer;
        if (!kind || !customer || (readAt.get(row.childId) ?? 0) >= now() - DAY) return [];
        return [{ parentId: row.parentId, childId: row.childId, customer, kind, eventAt: row.eventAt }];
      });
      return due.sort(byLookedAt).slice(0, limit);
    },
    async notePlanReadTried(childId) {
      await tick();
      if (rows.some((r) => r.childId === childId)) triedAt.set(childId, now());
    },
    async dueStartReads(limit) {
      await tick();
      const due = cards.flatMap((card): PlanRead[] => {
        const newest = newestStart(card.childId);
        if (newest?.state !== "started" || newest.finishedAt === null || newest.finishedAt <= now() - 40 * DAY) return [];
        const row = rows.find((r) => r.childId === card.childId);
        if (!row) return [{ parentId: card.parentId, childId: card.childId, customer: card.customer, kind: null, eventAt: null }];
        const kind = PLAN_START_READ_KINDS.find((k) => k === row.plan.kind);
        const read = readAt.get(row.childId) ?? 0;
        if (!kind || (read >= newest.finishedAt && read >= now() - DAY)) return [];
        return [{ parentId: row.parentId, childId: row.childId, customer: card.customer, kind, eventAt: row.eventAt }];
      });
      return due.sort((a, b) => (startTried(a) ?? -Infinity) - (startTried(b) ?? -Infinity) || a.childId.localeCompare(b.childId)).slice(0, limit);
    },
    async noteStartReadTried(childId) {
      await tick();
      const newest = newestStart(childId);
      if (newest?.state === "started") startTriedAt.set(`${childId}:${newest.generation}`, now());
    },
  };

  return {
    ...seams,
    reads,
    rows,
    starts,
    subscriptions,
    calls,
    fail,
    get writes() {
      return writes;
    },
    hold(operation: Operation) {
      let reached!: () => void;
      let release!: () => void;
      const at = new Promise<void>((resolve) => { reached = resolve; });
      held.set(operation, { reached, release: new Promise<void>((resolve) => { release = resolve; }) });
      return { reached: at, release };
    },
  };
}
