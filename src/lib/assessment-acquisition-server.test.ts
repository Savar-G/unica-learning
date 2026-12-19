import { beforeEach, expect, it, vi } from "vitest";
import { observeAssessmentOutcome } from "./assessment-acquisition-server";

const { rpc, after } = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ error: null })),
  after: vi.fn<(work: () => Promise<void>) => void>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after }));
vi.mock("./supabase-admin", () => ({ adminClient: () => ({ rpc }) }));
beforeEach(() => { vi.clearAllMocks(); });

it.each([
  { event: "finish", attempt: "a" },
  { event: "save", attempt: "a", parent: "p" },
  { event: "join", attempt: "a", parent: "p" },
  { event: "subscriptions", parent: "p" },
] as const)("requires both current signals before recording $event", async outcome => {
  const request = (cookie: string, grant: string) => new Request("https://example.org", {
    headers: { cookie: "unica_activity_consent=" + cookie, "x-assessment-consent": grant },
  });
  observeAssessmentOutcome(request("granted", ""), outcome);
  observeAssessmentOutcome(request("denied", "granted"), outcome);
  expect(after).not.toHaveBeenCalled();
  observeAssessmentOutcome(request("granted", "granted"), outcome);
  expect(after).toHaveBeenCalledOnce();
  await after.mock.calls[0][0]();
  if (outcome.event === "subscriptions") expect(rpc).toHaveBeenCalledWith("assessment_revenue_due", { p_parent: "p" });
  else expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith("observe_assessment_outcome", {
    p_event: outcome.event, p_parent: "parent" in outcome ? outcome.parent : null,
    p_attempt: "attempt" in outcome ? outcome.attempt : null,
  });
});
