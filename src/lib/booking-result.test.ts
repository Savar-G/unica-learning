import { describe, expect, it } from "vitest";
import { resultCopy } from "@/lib/booking-result";
import { WORKBOOK_DELAY_NOTICE, WORKBOOK_DELAY_ON } from "@/lib/workbook-delay";

const text = (c: ReturnType<typeof resultCopy>) => `${c.title} ${c.lead}`;

describe("a card that Stripe confirmed", () => {
  it("from an old booking: says the card is saved and that adding it charged nothing, then offers the online math assessment", () => {
    const c = resultCopy({ card: "saved", fromReport: false });
    expect(c.title).toBe("Your card is saved.");
    expect(c.lead).toMatch(/^Nothing was charged when you added your card\./);
    expect(c.lead).toContain("Your first payment is taken after delivery of your first workbook is confirmed.");
    expect(c.lead).not.toMatch(/first month is free/i);
    expect(c.lead).toMatch(/free online math assessment/);
    expect(text(c)).not.toMatch(/arrange/);
    expect(c.next).toEqual({ href: "/start", label: "Take free assessment" });
  });

  it("from the report: goes back to the account and asks for no new assessment", () => {
    const c = resultCopy({ card: "saved", fromReport: true });
    expect(c.lead).toMatch(/report stays in your account/);
    expect(text(c)).not.toMatch(/assessment/);
    expect(c.next.href).toBe("/account");
  });

  it("from the report, while workbooks are rebuilt: gives the approved wait word for word; the switch takes it away (#1247)", () => {
    expect(resultCopy({ card: "saved", fromReport: true, awaitingWorkbook: true, delay: true }).notice).toBe(WORKBOOK_DELAY_NOTICE);
    expect(resultCopy({ card: "saved", fromReport: true, awaitingWorkbook: true, delay: false }).notice).toBeNull();
    expect(resultCopy({ card: "saved", fromReport: true, awaitingWorkbook: true }).notice).toBe(WORKBOOK_DELAY_ON ? WORKBOOK_DELAY_NOTICE : null);
  });

  it("does not say the workbook is still coming when it arrived, or when we do not know", () => {
    for (const awaitingWorkbook of [false, undefined]) expect(resultCopy({ card: "saved", fromReport: true, awaitingWorkbook, delay: true }).notice).toBeNull();
  });

  it("gives the wait to no state without a saved card from a report: they have no results to see yet", () => {
    for (const card of ["saved", "unconfirmed", "pending", "refused", "not_added", "cancelled", null] as const) {
      for (const fromReport of [true, false]) {
        if (card === "saved" && fromReport) continue;
        expect(resultCopy({ card, fromReport, awaitingWorkbook: true, delay: true }).notice).toBeNull();
      }
    }
  });
});

describe("a card that could not be checked", () => {
  it("claims nothing, sends the parent to support, and does not invite a second card attempt", () => {
    const c = resultCopy({ card: "unconfirmed", fromReport: false });
    expect(c.title).toBe("We could not check whether your card was added.");
    expect(c.support).toBe(true);
    expect(text(c)).not.toMatch(/saved|add your card|Add card/);
    expect(c.next.href).toBe("/");
  });
});

describe("an old booking's card page, cancelled", () => {
  it("says no card was added, and offers the assessment instead of the plan form", () => {
    const c = resultCopy({ card: "cancelled", fromReport: false });
    expect(c.title).toBe("Your card was not added.");
    expect(text(c)).not.toMatch(/saved|plan|charged/);
    expect(c.next).toEqual({ href: "/start", label: "Take free assessment" });
  });
});

describe("a visit with no card return", () => {
  it("invents no success", () => {
    const c = resultCopy({ card: null, fromReport: false });
    expect(c.title).toBe("Thank you for your interest.");
    expect(text(c)).not.toMatch(/saved|received|waitlist/);
    expect(c.next.href).toBe("/start");
  });
});

describe("a report's card that Stripe confirmed but the site could not finish recording (UNI-360)", () => {
  it("never says the card is saved, says that adding it charged nothing, and asks the parent not to add it again", () => {
    for (const fromReport of [true, false]) {
      const c = resultCopy({ card: "pending", fromReport });
      expect(c.title).toBe("We are still checking your card.");
      expect(text(c)).not.toMatch(/is saved|card is saved|plan (has )?started|first month is free/i);
      expect(c.lead).toMatch(/^Nothing was charged when you added your card\./);
      expect(c.lead).toMatch(/do not add it again/);
      expect(c.support).toBe(true);
      expect(c.notice).toBeNull();
    }
    expect(resultCopy({ card: "pending", fromReport: true }).next.href).toBe("/account");
  });
});

describe("a report's card the report no longer offers a plan for (UNI-360)", () => {
  it("says plainly that no plan started and the card was not charged, names no cause and promises nothing more", () => {
    const c = resultCopy({ card: "refused", fromReport: true });
    expect(c.title).toBe("Your plan has not started.");
    expect(c.lead).toBe("This report does not offer a plan right now, so no plan was started. We removed your card and did not charge it. Contact us and we can help with the next step.");
    expect(text(c)).not.toMatch(/saved|lives|region|province|state|\bmoved|changed|will (never|not) start|refund|guarantee/i);
    expect(c.support).toBe(true);
    expect(c.notice).toBeNull();
    expect(c.next).toEqual({ href: "/account", label: "Back to your account" });
  });
});

describe("a second card the report no longer offers a plan for, while the first card stays saved (UNI-360)", () => {
  it("does not say this card is saved, says it was not added or charged, and keeps the first card", () => {
    const c = resultCopy({ card: "not_added", fromReport: true });
    expect(c.title).toBe("This card was not added.");
    expect(c.lead).toBe("This report does not offer a plan right now, so we removed this card and did not charge it. The card you added before stays saved. Contact us and we can help with the next step.");
    expect(text(c)).not.toMatch(/your card is saved|plan (has )?started|first month is free|lives|region|province|\bmoved|changed|refund|guarantee/i);
    expect(c.support).toBe(true);
    expect(c.notice).toBeNull();
    expect(c.next).toEqual({ href: "/account", label: "Back to your account" });
  });
});

it("never says that the family was not charged, because the page can be opened again after the first payment", () => {
  for (const card of ["saved", "unconfirmed", "pending", "refused", "not_added", "cancelled", null] as const) for (const fromReport of [true, false]) {
    for (const offer of [null, { monthly: 79.99, window: "ended" as const }]) expect(text(resultCopy({ card, fromReport, offer }))).not.toMatch(/not been charged|nothing was charged(?! when you added your card\.)/i);
  }
});

it("gives no delivery estimate in the delay notice", () => {
  expect(WORKBOOK_DELAY_NOTICE).not.toMatch(/\b(day|days|week|weeks|month|months)\b|\d/i);
  expect(WORKBOOK_DELAY_NOTICE).toBe("We're improving our workbooks right now, so your child's first workbook will take longer to arrive. We'll email you when it's on its way. You won't pay anything until it arrives. In the meantime, you can see your child's results and report.");
});
