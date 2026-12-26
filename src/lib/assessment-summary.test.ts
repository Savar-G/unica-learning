import { describe, expect, it, vi } from "vitest";
import { cardStartCopy, cardSummary, priceWords, reportBookPicture, reportStartCopy, reportSummary, SUMMARY_ROWS, waitlistCopy } from "@/lib/assessment-summary";
import { cardTerms, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { sampleReportWithBook } from "@/lib/sample-book-one";
import { sampleReportView } from "@/lib/sample-children";
import { sampleReportCard } from "@/lib/sample-report-card";
import { PLANS } from "@/lib/site";

vi.mock("server-only", () => ({}));

const price = PLANS.one.price;
const offers: FamilyPlanOffer[] = [
  { monthly: price, window: "none" },
  { monthly: price, window: "ended" },
  { monthly: price, window: "new" },
  { monthly: price, window: "own" },
  { monthly: price, window: "open", endsOn: "January 4" },
] as FamilyPlanOffer[];
const words = (copy: ReturnType<typeof reportStartCopy>) => [copy.title, copy.lead, copy.button, copy.price?.lead, copy.price?.text, ...copy.details, copy.done.title, copy.done.text].join(" ");

describe("the short result", () => {
  it("shows at most three rows in each group, with the full count beside them", () => {
    const summary = reportSummary(sampleReportWithBook());
    for (const group of [summary.well, summary.gaps]) expect(group?.rows.length ?? 0).toBeLessThanOrEqual(SUMMARY_ROWS);
    expect(summary.headline).toContain("Leah");
  });

  it("marks both the working level and the school grade on the scale", () => {
    const { scale } = reportSummary(sampleReportView());
    const values = scale!.levels.map((l) => l.value);
    expect(values).toContain(scale!.working);
    expect(values).toContain(scale!.school);
  });

  it("reads the new test's report the same way", () => {
    const summary = cardSummary({ card: sampleReportCard("Kai", "plan"), childName: "Kai", earlySign: null, questions: "20 questions", date: "December 4, 2026" });
    expect(summary.headline).toContain("Kai");
    expect(summary.done).toBe("20 questions · Finished December 4, 2026");
    for (const group of [summary.well, summary.gaps]) expect(group?.rows.length ?? 0).toBeLessThanOrEqual(SUMMARY_ROWS);
  });
});

describe("the plan start words", () => {
  it.each(offers)("gives the price for the $window window and never says trial, she or her", (planOffer) => {
    for (const copy of [reportStartCopy({ ...sampleReportView(), planOffer }), cardStartCopy(sampleReportCard("Leah", "plan"), "Leah", planOffer)]) {
      expect(copy.title).toBe("Start Leah's plan");
      expect(copy.button).toBe("Start plan");
      expect(copy.price!.text).toContain(`CAD ${price.toFixed(2)} a month`);
      expect(words(copy)).not.toMatch(/\b(?:trial|she|her)\b/i);
    }
  });

  it.each(["none", "ended"] as const)("promises no free time once the window is %s", (window) => {
    const copy = reportStartCopy({ ...sampleReportView(), planOffer: { monthly: price, window } });
    expect(words(copy)).not.toMatch(/free (?:month|window)|days are free/i);
    expect(priceWords({ monthly: price, window }).lead).toBe("You pay after it arrives.");
  });

  it("gives a new family one shared free month, not one for each child", () => {
    const { lead, text } = priceWords({ monthly: price, window: "new" });
    expect(lead).toBe("Your family has one free month.");
    expect(text).toContain("your family's first workbook");
  });

  it.each(offers)("never says at most on the assessment page in the $window window, and still says when the price is less", (planOffer) => {
    const copy = reportStartCopy({ ...sampleReportView(), planOffer });
    expect(words(copy)).not.toMatch(/at most/i);
    expect(copy.details.join(" ")).toContain("It can be less:");
  });

  it("says the same first payment as the payment page, which adds at most", () => {
    const offer: FamilyPlanOffer = { monthly: price, window: "none" };
    const first = "Your first payment is CAD 79.99, charged when we confirm your child's first workbook has arrived.";
    expect(cardTerms(offer).replaceAll("at most ", "")).toContain(first);
    expect(words(reportStartCopy({ ...sampleReportView(), planOffer: offer }))).toContain(first);
  });

  it("shows no price and no payment words on the waitlist", () => {
    const copy = waitlistCopy("Kai", sampleReportCard("Kai", "waitlist"));
    expect(copy.price?.lead).toBeNull();
    expect(words(copy)).not.toMatch(/CAD|\$|card|payment/i);
  });
});

it("shows a page from the new workbook for the level the child starts at", () => {
  const picture = reportBookPicture(sampleReportView());
  expect([2, 3, 4, 7]).toContain(picture.page);
  expect(picture.childName).toBe("Leah");
});
