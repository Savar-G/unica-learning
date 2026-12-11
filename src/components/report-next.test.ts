import { expect, it, vi } from "vitest";
import type { WaitlistResult } from "@/lib/next-step";
import { waitlistAnswer } from "@/components/report-next-request";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it.each(["joined", "already"] as const)("confirms the waitlist only for a 200 that says %s", (state) => {
  expect(waitlistAnswer(200, { ok: true, state })).toBe(state);
});

it.each([
  ["another 2xx", 201, { ok: true, state: "joined" }],
  ["a 200 that failed", 200, { ok: false, error: "store_failed" }],
  ["a 200 with an unknown state", 200, { ok: true, state: "pending" }],
  ["a 200 without ok", 200, { state: "joined" }],
  ["a 200 with no body", 200, null],
  ["a network failure", 0, null],
  ["a refused join", 409, { ok: false, error: "invalid" }],
] as const)("treats %s as an error the parent can retry", (_case, status, body) => {
  expect(waitlistAnswer(status, body as unknown as WaitlistResult | null)).toBeNull();
});
