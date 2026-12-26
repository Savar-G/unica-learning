import { expect, it, vi } from "vitest";
import { adminStartCharge, cancelWords, cardTerms, deliveryWords, familyPlanWords as w, firstPaymentWords, paymentWords, sameOffer, type FamilyPlanOffer } from "@/lib/family-plan-words";

it("pins every text character for character", () => {
  expect([
    w.siblingStop, w.adminAction, w.adminConfirm("Kai"), w.monthly(59.99), w.firstCharge("December 10, 2026"), w.emailUnconfirmed,
    w.reportButton, w.reportHeading("Kai"), w.whenReady, w.arrival, w.firstPayment, w.siblingPrice,
    w.cancel, w.cancelFree, w.referral, w.emailSubject("Kai"), w.planStarted("Kai"), w.emailPreview,
  ]).toEqual([
    "This child is a sibling. Their price (CAD 59.99) can start once the sibling update ships.",
    "Workbook delivered: start plan",
    "Has Kai's first workbook arrived at their home?",
    "CAD 59.99 a month.",
    "First payment due: December 10, 2026.",
    "We could not confirm the plan start email.",
    "Start plan",
    "Start Kai's plan",
    "Start the plan when you are ready.",
    "Your plan starts when the first workbook arrives at your home.",
    "Your first payment is taken after delivery of your first workbook is confirmed.",
    "Each child after the first is CAD 59.99 a month in Canada or USD 39.99 a month in the United States.",
    "To stop before the plan starts, email contact@unicalearning.com and you pay nothing. After it starts, you can cancel in your account at any time.",
    "To stop before the plan starts, email contact@unicalearning.com. After it starts, cancel in your account before your first payment and you pay nothing.",
    "An eligible referral benefit gives 50% off one paid month.",
    "Welcome to Unica Learning: Kai's plan",
    "Kai's plan has started.",
    "Your plan has started.",
  ]);
});

const none: FamilyPlanOffer = { monthly: 79.99, window: "none" };
const fresh: FamilyPlanOffer = { monthly: 79.99, window: "new" };
const own: FamilyPlanOffer = { monthly: 59.99, window: "own" };
const open: FamilyPlanOffer = { monthly: 59.99, window: "open", endsAt: "2026-12-10T18:00:00Z", endsOn: "December 10, 2026" };

it.each([
  [none, "Nothing is charged when you add your card. Your first payment is at most CAD 79.99, charged when we confirm your child's first workbook has arrived. After that, it's at most CAD 79.99 a month until you cancel. It can be less: each child after the first is CAD 59.99 a month, and an eligible referral benefit gives 50% off one paid month. To stop before the plan starts, email contact@unicalearning.com and you pay nothing. After it starts, you can cancel in your account at any time."],
  [fresh, "Nothing is charged when you add your card. Your family has one free month. It starts when we confirm your family's first workbook has arrived. Your first payment is 30 days later and is at most CAD 79.99. After that, it's at most CAD 79.99 a month until you cancel. It can be less: each child after the first is CAD 59.99 a month, and an eligible referral benefit gives 50% off one paid month. To stop before the plan starts, email contact@unicalearning.com. After it starts, cancel in your account before your first payment and you pay nothing."],
  [own, "Nothing is charged when you add your card. Your child's first 30 days are free. They start when we confirm your child's first workbook has arrived. Your first payment is 30 days later and is at most CAD 59.99. After that, it's at most CAD 59.99 a month until you cancel. It can be less: an eligible referral benefit gives 50% off one paid month. To stop before the plan starts, email contact@unicalearning.com. After it starts, cancel in your account before your first payment and you pay nothing."],
  [open, "Nothing is charged when you add your card. Your family's free month ends on December 10, 2026. If we confirm before then that your child's first workbook has arrived, your first payment is on that date. If it arrives later, your first payment is when we confirm it. Either way, it is at most CAD 59.99. After that, it's at most CAD 59.99 a month until you cancel. It can be less: an eligible referral benefit gives 50% off one paid month. To stop before the plan starts, email contact@unicalearning.com. After it starts, cancel in your account before your first payment and you pay nothing."],
])("pins what a parent reads before saving a card: %j", (offer, text) => {
  expect(cardTerms(offer)).toBe(text);
  expect(text.length).toBeLessThanOrEqual(1200);
});

it.each([none, fresh, own, open])("names only US dollars and the US sibling price to a US family: %j", (offer) => {
  const first = offer.monthly === 79.99;
  const us: FamilyPlanOffer = { ...offer, monthly: first ? 55.99 : 39.99, currency: "USD" };
  expect(cardTerms(us)).toBe(cardTerms(offer).replaceAll("CAD 79.99", "USD 55.99").replaceAll("CAD 59.99", "USD 39.99"));
  expect(cardTerms(us) + paymentWords(us, "plain")).not.toContain("CAD");
  expect(paymentWords(us, "plain")).toBe(paymentWords(us).replaceAll("at most ", ""));
  expect(adminStartCharge(us)).toContain(first ? "USD 55.99" : "USD 39.99");
});

it("treats the same amount in another currency as another offer", () => {
  expect(sameOffer({ monthly: 79.99, window: "none" }, none)).toBe(true);
  expect(sameOffer({ monthly: 79.99, window: "none", currency: "CAD" }, none)).toBe(true);
  expect(sameOffer({ monthly: 79.99, window: "none" }, { ...none, currency: "USD" })).toBe(false);
});

it("names the country the workbooks go to", () => {
  expect([null, none, { ...none, currency: "USD" } as const].map(deliveryWords)).toEqual([
    "Delivery within Canada and the United States is included.", "Delivery within Canada is included.", "Delivery within the United States is included.",
  ]);
});

it.each([none, fresh, own, open])("names the family's price only as the most it can pay, and says when it is less: %j", (offer) => {
  const price = `CAD ${offer.monthly}`;
  for (const text of [cardTerms(offer), paymentWords(offer)]) {
    expect(text.replaceAll(`at most ${price}`, "")).not.toContain(price);
    expect(text).toContain("It can be less:");
  }
  expect(firstPaymentWords(offer).replaceAll(`at most ${price}`, "")).not.toContain("CAD");
  expect(adminStartCharge(offer)).toContain(`up to ${price}`);
});

it("says free month only to a family that has one", () => {
  for (const offer of [none, { ...none, window: "ended" } as const, null]) expect(`${paymentWords(offer)} ${cancelWords(offer)}`).not.toMatch(/free/i);
  for (const offer of [fresh, open]) expect(paymentWords(offer)).toContain("free month");
  expect(paymentWords(own)).toContain("30 days are free");
  expect(paymentWords(own)).not.toMatch(/family/);
});

it("builds the approved sibling sentence from ADDITIONAL_CHILD_PRICE", async () => {
  vi.resetModules();
  vi.doMock("@/lib/site", async original => ({ ...await original<typeof import("@/lib/site")>(), ADDITIONAL_CHILD_PRICE: 61.23 }));
  try { expect((await import("@/lib/family-plan-words")).familyPlanWords.siblingPrice).toBe("Each child after the first is CAD 61.23 a month in Canada or USD 39.99 a month in the United States."); }
  finally { vi.doUnmock("@/lib/site"); vi.resetModules(); }
});
