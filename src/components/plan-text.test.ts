import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/link", () => ({ default: ({ children }: { children: unknown }) => children }));
import { PlanText } from "@/components/plan-text";
import { familyZone } from "@/lib/family-time";

const zone = familyZone({ timeZone: "America/Vancouver", postal: null, province: null });
const text = (plan: Parameters<typeof PlanText>[0]["plan"]) =>
  renderToStaticMarkup(createElement(PlanText, { plan, zone, cardUpdate: "here" })).replace(/<[^>]+>/g, "");

it("words a cancelled free month with its end date, and keeps the unknown line for an unknown plan", () => {
  expect(text({ kind: "ending", endsOn: "2026-12-22T20:42:20.000Z", free: true })).toBe("Cancelled. The plan ends on December 22, 2026. We will not charge your card.");
  expect(text({ kind: "unknown" })).toBe("We cannot load this plan now.");
});

it.each([
  [{ monthly: 79.99, window: "none" }, "Your first payment is at most CAD 79.99, charged when we confirm your child's first workbook has arrived."],
  [{ monthly: 79.99, window: "new" }, "Your family has one free month."],
  [{ monthly: 59.99, window: "own" }, "Your child's first 30 days are free."],
  [{ monthly: 59.99, window: "open", endsAt: "2026-12-10T18:00:00Z", endsOn: "December 10, 2026" }, "Your family's free month ends on December 10, 2026."],
  [null, "Your first payment is taken after delivery of your first workbook is confirmed."],
] as const)("tells a parent with a saved card when the first payment is: %j", (offer, words) => {
  const page = renderToStaticMarkup(createElement(PlanText, { plan: { kind: "not_started" }, zone, cardUpdate: "here", offer })).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
  expect(page).toMatch(/^Your card is saved\. /);
  expect(page).not.toMatch(/nothing/i);
  expect(page).toContain(words);
  if (!offer || offer.window === "none") expect(page).not.toMatch(/free/i);
});
