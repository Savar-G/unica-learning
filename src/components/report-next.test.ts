import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ReportNextView } from "@/components/report-next";
import { freeMonthWords } from "@/lib/parent-assessment";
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

it.each(["later", "choose", "unknown", "error", "saved"] as const)("never says that nothing was charged or will be charged today: %s", (card) => {
  for (const words of [undefined, freeMonthWords("Asha", null)]) for (const cancelled of [true, false]) {
    const html = renderToStaticMarkup(createElement(ReportNextView, {
      reportId: "r", step: { kind: "card", title: "Title", text: "Text", plans: [{ plan: "one", label: "Choose", price: 79.99 }] }, childName: "Asha", province: "BC", src: "report", asked: false,
      start: { cancelled, saved: false }, words, card, wait: "ask", busy: null, announce: "", savedPlan: null, choose() {}, join() {}, checkAgain() {},
    } as unknown as Parameters<typeof ReportNextView>[0]));
    expect(html).not.toMatch(/not been charged|nothing was charged|charged today/i);
    if (words && card === "choose") expect(html).toContain("Nothing is charged when you add your card.");
  }
});
