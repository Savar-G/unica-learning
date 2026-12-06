import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prior, queue, scheduled } = vi.hoisted(() => ({ prior: vi.fn(), queue: vi.fn(), scheduled: [] as (() => unknown)[] }));

vi.mock("next/server", () => ({ after: (task: () => unknown) => { scheduled.push(task); } }));
vi.mock("@/lib/assessment-v2-report/preview-server", () => ({ queueWorkbookPreview: queue }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: () => null }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({
  claimV2Session: () => null,
  claimV2ServerDeps: () => ({ store: {}, now: () => 0, onClaim: prior }),
}));
vi.mock("@/lib/assessment-v2-attempt/claim-route", () => ({
  claimAttemptRoute: async (_request: Request, _id: string, _access: unknown, _session: unknown, deps: () => { onClaim: (...args: unknown[]) => void } | null) => {
    deps()?.onClaim("parent-1", "attempt-1");
    return new Response(null, { status: 204 });
  },
}));

import { POST } from "./route";

describe("claim route", () => {
  beforeEach(() => { scheduled.length = 0; vi.stubEnv("REPORT_V2_ENABLED", "on"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

  async function claim() {
    await POST(new Request("https://unica.test/api/assessment-v2/attempts/attempt-1/claim", { method: "POST" }), { params: Promise.resolve({ id: "attempt-1" }) } as never);
  }

  it("keeps the handler the claim already had and queues the preview after it", async () => {
    await claim();
    expect(prior).toHaveBeenCalledWith("parent-1", "attempt-1");
    expect(scheduled).toHaveLength(1);
    await scheduled[0]();
    expect(queue).toHaveBeenCalledWith("parent-1", "attempt-1");
  });

  it("queues no preview while the report redesign is off, and still runs the earlier handler", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    await claim();
    expect(prior).toHaveBeenCalledTimes(1);
    expect(scheduled).toEqual([]);
  });
});
