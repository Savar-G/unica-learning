import type { CardEvidence, CardKey, CardRecord, SavedCards } from "@/lib/saved-card";
import type { PlanCurrency } from "@/lib/site";

export interface MemoryCardRow extends CardRecord, CardKey {
  reportId: string | null;
  savedSession?: string | null;
  currency?: PlanCurrency;
}

type Operation = "load" | "choose" | "record" | "find" | "keepPlan" | "methodsInUse" | "release";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const recordOf = ({ id, plan, price, stripe_customer_id, card_saved_at }: MemoryCardRow): CardRecord =>
  ({ id, plan, price, stripe_customer_id, card_saved_at });

export function memorySavedCards({ rows: initial = [], saved: cards = [], offered = () => true, inUse = [], planCards = [] }: {
  rows?: MemoryCardRow[]; saved?: CardEvidence[]; offered?: (evidence: CardEvidence) => boolean; inUse?: string[]; planCards?: string[];
} = {}) {
  const rows = initial.map((r) => ({ ...r }));
  const saved = [...cards];
  const alerts: { session: string; ref: string }[] = [];
  const customerPlans = new Map<string, string>();
  const calls: Record<Operation, number> = { load: 0, choose: 0, record: 0, find: 0, keepPlan: 0, methodsInUse: 0, release: 0 };
  const attached = new Map<string, Set<string>>();
  for (const c of cards) if (c.paymentMethod) (attached.get(c.customer) ?? attached.set(c.customer, new Set()).get(c.customer)!).add(c.paymentMethod);
  let next = rows.length;
  const fail: Partial<Record<Operation, Error>> = {};
  const held = new Map<Operation, { reached: () => void; release: Promise<void> }>();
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
  const mine = (key: CardKey) => rows.find((r) => r.childId === key.childId && r.parentId === key.parentId);

  const cardsSeam: SavedCards = {
    store: {
      async load(key) {
        await begin("load");
        const row = mine(key);
        return answer("load", row ? recordOf(row) : null);
      },
      async choose(key, { reportId, plan, price, currency }) {
        await begin("choose");
        let row = rows.find((r) => r.childId === key.childId);
        if (row && row.parentId !== key.parentId) throw new Error("Another family's child");
        if (!row) {
          row = { id: `card-${++next}`, ...key, reportId, plan, price, currency, stripe_customer_id: null, card_saved_at: null };
          rows.push(row);
        } else if (!row.card_saved_at) Object.assign(row, { reportId, plan, price, currency });
        return answer("choose", recordOf(row));
      },
      async record(evidence) {
        await begin("record");
        const row = rows.find((r) => r.id === evidence.ref && r.stripe_customer_id === evidence.customer);
        if (!row) return answer("record", null);
        const savedBefore = !!row.card_saved_at;
        if (savedBefore && row.savedSession === evidence.session) {
          return answer("record", { state: "saved" as const, plan: row.plan, recorded: false });
        }
        const isOffered = offered(evidence);
        const alert = () => {
          const alerted = !alerts.some((a) => a.session === evidence.session);
          if (alerted) alerts.push({ session: evidence.session, ref: evidence.ref });
          return alerted;
        };
        if (savedBefore && !row.savedSession) {
          if (!isOffered) alert();
          return answer("record", { state: "saved" as const, plan: row.plan, recorded: false, ...(!isOffered && { unverified: true as const }) });
        }
        if (!isOffered || alerts.some((a) => a.session === evidence.session)) {
          return answer("record", { state: "refused" as const, alerted: alert(), savedBefore });
        }
        if (savedBefore) return answer("record", { state: "saved" as const, plan: row.plan, recorded: false });
        Object.assign(row, { card_saved_at: evidence.savedAt, savedSession: evidence.session, ...evidence.savedFor });
        return answer("record", { state: "saved" as const, plan: row.plan, recorded: true });
      },
      async methodsInUse() {
        await begin("methodsInUse");
        return answer("methodsInUse", [...inUse]);
      },
    },
    provider: {
      async find({ id, customer }) {
        await begin("find");
        const onCustomer = saved.filter((c) => c.customer === customer);
        const mine = onCustomer.filter((c) => c.ref === id).sort((a, b) => a.savedAt.localeCompare(b.savedAt));
        if (!mine.length && onCustomer.length) throw new Error("A finished card setup does not match the row");
        return answer("find", mine);
      },
      async keepPlan(evidence) {
        await begin("keepPlan");
        customerPlans.set(evidence.customer, evidence.metadata.plan);
        return answer("keepPlan", undefined);
      },
      async release(evidence, used) {
        await begin("release");
        const method = evidence.paymentMethod;
        if (!method || used.includes(method) || planCards.includes(method)) return answer("release", "kept" as const);
        attached.get(evidence.customer)?.delete(method);
        return answer("release", "removed" as const);
      },
    },
  };

  return {
    ...cardsSeam,
    rows,
    saved,
    alerts,
    attached,
    customerPlans,
    calls,
    fail,
    hold(operation: Operation) {
      let reached!: () => void;
      let release!: () => void;
      const at = new Promise<void>((resolve) => { reached = resolve; });
      held.set(operation, { reached, release: new Promise<void>((resolve) => { release = resolve; }) });
      return { reached: at, release };
    },
  };
}
