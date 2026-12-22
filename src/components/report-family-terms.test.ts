import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { paymentWords } from "@/lib/family-plan-words";
import { nextStep } from "@/lib/report-view";
import { sampleReportView } from "@/lib/sample-children";
import { ReportNextView } from "@/components/report-next";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it.each([
  [{ monthly: 59.99, window: "open", endsAt: "2026-12-10T18:00:00Z", endsOn: "December 10, 2026" } as const, "free month ends on December 10, 2026"],
  [{ monthly: 59.99, window: "ended" } as const, "first payment is at most CAD 59.99, charged when we confirm"],
])("shows the real sibling price and timing in both report views: %j", (offer, words) => {
  const step = nextStep({ ...sampleReportView(), planOffer: offer });
  expect(step.plans).toEqual([{ plan: "one", subject: "Math", price: 59.99, label: "Up to CAD 59.99 a month." }]);
  expect(step.text).toContain(paymentWords(offer));
  expect(step.text).toContain(words);
  for (const card of ["choose", "saved"] as const) {
    const html = renderToStaticMarkup(createElement(ReportNextView, { step, card, reportId: "report", childName: "Kai", province: "BC", src: "account", asked: false, start: { saved: card === "saved" ? "one" : null, joined: false, cancelled: false }, wait: "join", busy: null, announce: "", savedPlan: "one", choose: () => {}, join: () => {}, checkAgain: () => {} }));
    expect(html).toContain("CAD 59.99 a month");
    expect(html).not.toContain("79.99");
    expect(html).toContain(words);
    if (offer.window === "ended") expect(html).not.toMatch(/free month/i);
  }
});

it("shows no price offer when the family terms cannot be read", () => {
  const step = nextStep({ ...sampleReportView(), planOffer: null });
  expect(step.plans).toEqual([]);
  expect(step.text).not.toContain("79.99");
});
