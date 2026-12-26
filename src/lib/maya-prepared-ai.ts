import type { AiClient } from "@/lib/ai-client";
import type { CallBudget, Handle } from "@/lib/maya-spend-block";
import { requestContext, withRequestContext } from "@/lib/maya-request-trace";
import { SpendRefused, type MeterHooks } from "@/lib/maya-spend-ai";
import { stoppedCostUsd } from "@/lib/maya-stopped-cost";

export function preparedAi(make: (hooks: MeterHooks) => AiClient, budget: Pick<CallBudget, "canSend">, handle: Handle, base: typeof globalThis.fetch = globalThis.fetch, diagnosticHandleId?: string): AiClient {
  let claimed = false;
  let dispatched = false;
  const allowed = () => !dispatched && budget.canSend(handle);
  return {
    model: make({ fetch: base, onRequest: async () => {} }).model,
    async json(request, signal) {
      if (claimed) throw new SpendRefused("paused");
      claimed = true;
      let sent: unknown = null;
      let priced = false;
      const onCost = (usd: number) => { priced = true; request.onCost?.(usd); };
      const client = make({
        onRequest: async () => { if (!allowed()) throw new SpendRefused("paused"); },
        fetch: async (input, init) => {
          if (signal.aborted || !allowed()) throw new SpendRefused("paused");
          dispatched = true;
          sent = init?.body;
          const response = await base(input, init);
          if (!response.ok) onCost(0);
          return response;
        },
      });
      const source = requestContext().source === "prepared_interim" ? "prepared_interim" : "prepared_expected";
      try { return await withRequestContext({ source, turnId: null, diagnosticHandleId: diagnosticHandleId ?? null }, () => client.json({ ...request, onCost }, signal)); }
      finally {
        const estimate = dispatched && !priced ? stoppedCostUsd(sent) : null;
        if (!dispatched) onCost(0);
        else if (estimate !== null) request.onCost?.(estimate, true);
      }
    },
  };
}
