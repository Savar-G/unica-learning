import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { withRequestContext } from "@/lib/maya-request-trace";
import { chargeOf, RESERVE_USD, usdToMicros, type Charge, type SpendCall, type SpendLedger } from "@/lib/maya-spend";
import { stoppedCostUsd } from "@/lib/maya-stopped-cost";

export const STOPPED_BILL_MS = 8_000;

export class SpendRefused extends Error {
  constructor(readonly state: "week_used" | "paused") {
    super(state === "week_used" ? "Maya's time for this week is used up" : "Maya could not check her time");
    this.name = "SpendRefused";
  }
}

export interface Meter {
  ledger: SpendLedger;
  charge: Charge;
  callId: string | null;
  budgetKey?: string;
  newId: () => string;
  safetyRead?: boolean;
}

export interface MeterHooks {
  fetch: typeof globalThis.fetch;
  onRequest: () => Promise<void>;
}

function finishForBill(request: AiJsonRequest, signal: AbortSignal, run: (request: AiJsonRequest, signal: AbortSignal, stopped: () => boolean) => Promise<unknown>): Promise<unknown> {
  const connection = new AbortController();
  return new Promise((resolve, reject) => {
    let limit: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      limit = setTimeout(() => connection.abort(), STOPPED_BILL_MS);
      reject(new Error("time is up"));
    };
    const { onText } = request;
    const running = run({ ...request, ...(onText ? { onText: (soFar) => { if (!signal.aborted) onText(soFar); } } : {}) }, connection.signal, () => signal.aborted);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    void running.then(resolve, reject).finally(() => { clearTimeout(limit); signal.removeEventListener("abort", stop); });
  });
}

export function meteredAi(make: (hooks: MeterHooks) => AiClient, meter: Meter, what: keyof typeof RESERVE_USD, base: typeof globalThis.fetch = globalThis.fetch): AiClient {
  const { ledger, safetyRead = false } = meter;
  const charge: Charge = safetyRead ? { kind: "global", parentId: meter.charge.parentId, childId: meter.charge.childId } : meter.charge;
  const settle = async (id: string, usd: number | null) => {
    await ledger.settleUsd(id, usd).catch((e: unknown) => {
      console.error("[maya spend] not settled", id, e instanceof Error ? e.message : String(e));
    });
  };
  const send = async (request: AiJsonRequest, signal: AbortSignal, stopped: () => boolean) => {
    const attempt: { id: string | null; sent: boolean; body: unknown } = { id: null, sent: false, body: null };
    let dispatchRefusal: SpendRefused | null = null;
    const onRequest = async () => {
      if (stopped()) throw new Error("time is up");
      const id = meter.newId();
      try {
        const reserved = await ledger.reserve({ id, charge, callId: meter.callId, budgetKey: meter.budgetKey, what, micros: usdToMicros(RESERVE_USD[what], ledger.config), force: safetyRead });
        if (!reserved.ok) throw new SpendRefused(reserved.state);
        attempt.id = id;
        attempt.sent = false;
      } catch (e) {
        if (!safetyRead) throw e;
        attempt.id = null;
        console.error("[maya spend] a safety read goes without the ledger", e instanceof Error ? e.message : String(e));
      }
    };
    const counted: typeof globalThis.fetch = async (input, init) => {
      let body = init?.body;
      if (typeof body === "string") {
        try {
          body = JSON.stringify({ ...JSON.parse(body), usage: { include: true } });
        } catch {
        }
      }
      const id = attempt.id;
      if (stopped()) throw new Error("time is up");
      if (!safetyRead && id && !ledger.canSend(id)) {
        attempt.id = null;
        await settle(id, 0);
        dispatchRefusal = new SpendRefused("paused");
        throw dispatchRefusal;
      }
      attempt.sent = true;
      attempt.body = body;
      const unknown = stoppedCostUsd(body);
      let res: Response;
      try {
        res = await base(input, { ...init, body });
      } catch (e) {
        attempt.id = null;
        if (id) await settle(id, unknown);
        throw e;
      }
      const costOf = (cost: unknown) => (typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : res.ok ? unknown : 0);
      if (res.ok && (res.headers.get("content-type") ?? "").includes("text/event-stream")) {
        attempt.id = null;
        const copy = res.clone();
        void copy.text().then((text) => {
          let cost: unknown;
          for (const line of text.split("\n")) {
            if (!line.startsWith("data:")) continue;
            try {
              const usage = (JSON.parse(line.slice(5).trim()) as { usage?: { cost?: unknown } }).usage;
              if (usage?.cost !== undefined) cost = usage.cost;
            } catch {
            }
          }
          return id ? settle(id, costOf(cost)) : undefined;
        }, () => (id ? settle(id, unknown) : undefined));
        return res;
      }
      let cost: unknown;
      try {
        cost = (JSON.parse(await res.clone().text()) as { usage?: { cost?: unknown } }).usage?.cost;
      } catch {
        cost = undefined;
      }
      attempt.id = null;
      if (id) await settle(id, costOf(cost));
      return res;
    };
    try {
      return await withRequestContext(what === "review" ? { source: "review" } : what === "model" ? { source: "model" } : {}, () => make({ fetch: counted, onRequest }).json(request, signal));
    } catch (e) {
      throw dispatchRefusal ?? e;
    } finally {
      if (attempt.id) await settle(attempt.id, attempt.sent ? stoppedCostUsd(attempt.body) : 0);
    }
  };
  return {
    model: make({ fetch: base, onRequest: async () => {} }).model,
    json: (request, signal) => meter.budgetKey !== undefined && !safetyRead ? finishForBill(request, signal, send) : send(request, signal, () => signal.aborted),
  };
}

export async function profileAi(ledger: SpendLedger, call: SpendCall, newId: () => string, make: (hooks: MeterHooks) => AiClient, base: typeof globalThis.fetch = globalThis.fetch): Promise<{ ai: AiClient | null; keepFindings: boolean }> {
  const charge = chargeOf(call);
  if ((await ledger.state(charge)) !== "open") return { ai: null, keepFindings: true };
  return { ai: meteredAi(make, { ledger, charge, callId: call.id, newId }, "profile", base), keepFindings: false };
}
