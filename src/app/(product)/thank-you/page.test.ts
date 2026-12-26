import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { CardUnavailable, RecordedCard } from "@/lib/saved-card";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`Redirect to ${path}`); } }));
const family = vi.hoisted(() => ({} as Record<string, string>));
const delivery = vi.hoisted(() => ({ awaits: vi.fn<() => Promise<boolean>>() }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/family-plan-offer-server", () => ({ showFamilyPlanOffer: async () => null }));
vi.mock("@/lib/workbook-delivery-store", () => ({ awaitsFirstWorkbook: delivery.awaits }));
const recorded = vi.hoisted(() => ({ value: { state: "saved", plan: "one" } as RecordedCard | CardUnavailable }));
vi.mock("@/lib/next-step-server", () => ({ recordCardSaved: vi.fn(async () => recorded.value) }));
vi.mock("@/lib/stripe", () => ({
  REPORT_SOURCE: "report",
  stripe: () => ({ checkout: { sessions: { retrieve: async () => ({
    id: "cs_test_aaaaaaaaaaaa", mode: "setup", status: "complete", created: 1, customer: "cus_1", client_reference_id: "card-a",
    metadata: { ref: "card-a", plan: "one", price: "79.99", source: "report", ...family },
    setup_intent: { id: "seti_1", status: "succeeded", customer: "cus_1" },
  }) } } }),
}));

const { default: ThankYou } = await import("./page");
const { recordCardSaved } = await import("@/lib/next-step-server");

async function cardShown(state: RecordedCard | CardUnavailable) {
  recorded.value = state;
  const page = await ThankYou({ searchParams: Promise.resolve({ session_id: "cs_test_aaaaaaaaaaaa", from: "report" }) } as never) as ReactElement<{ children: ReactElement<{ card: string; confirmationRef: string | null; path: string; currency?: string }> }>;
  return page.props.children.props;
}

describe("the thank-you page for a report's card", () => {
  it("says saved only when the site recorded the card", async () => {
    expect(await cardShown({ state: "saved", plan: "one" })).toMatchObject({ card: "saved", confirmationRef: "card-a", path: "report" });
  });

  it.each([
    ["is still coming", async () => true, true],
    ["arrived", async () => false, false],
    ["cannot be read", async () => { throw Error("store_failed"); }, false],
  ])("passes on that the first workbook %s when the page is opened again", async (_name, awaits, shown) => {
    Object.assign(family, { parent_id: "parent-a", child_id: "child-a" });
    delivery.awaits.mockImplementation(awaits);
    try { expect(await cardShown({ state: "saved", plan: "one" })).toMatchObject({ card: "saved", awaitingWorkbook: shown }); }
    finally { delete family.parent_id; delete family.child_id; }
  });

  it("takes the currency from the finished payment page when the offer cannot be read", async () => {
    expect((await cardShown({ state: "saved", plan: "one" })).currency).toBeUndefined();
    family.currency = "USD";
    try { expect(await cardShown({ state: "saved", plan: "one" })).toMatchObject({ offer: null, currency: "USD" }); }
    finally { delete family.currency; }
  });

  it("records the time the payment page was opened, not the time this page is read", async () => {
    await cardShown({ state: "saved", plan: "one" });
    expect(vi.mocked(recordCardSaved).mock.lastCall?.[0]).toMatchObject({ savedAt: "1970-01-01T00:00:01.000Z" });
  });

  it("shows the pending state, never saved, when the record's result is unknown", async () => {
    expect(await cardShown({ state: "unknown" })).toMatchObject({ card: "pending", confirmationRef: null });
  });

  it("shows the refused state when the report no longer offers the plan", async () => {
    expect(await cardShown({ state: "refused", savedBefore: false, removed: true })).toMatchObject({ card: "refused", confirmationRef: null });
  });

  it("does not say saved for a second session's card the report refused, while the first card stays saved", async () => {
    expect(await cardShown({ state: "refused", savedBefore: true, removed: true })).toMatchObject({ card: "not_added", confirmationRef: null });
  });

  it("does not say the card was removed when it stayed on the customer or its removal did not finish", async () => {
    expect(await cardShown({ state: "refused", savedBefore: false, removed: false })).toMatchObject({ card: "pending", confirmationRef: null });
    expect(await cardShown({ state: "refused", savedBefore: true, removed: false })).toMatchObject({ card: "pending", confirmationRef: null });
  });

  it("returns to the current report after a stale winning checkout or completed refusal", async () => {
    const reportId = "abc-report";
    await expect(cardShown({ state: "rejected", reportId })).rejects.toThrow("Redirect to /account/report/abc-report");
    await expect(cardShown({ state: "refused", savedBefore: false, removed: true, reportId })).rejects.toThrow("Redirect to /account/report/abc-report");
    expect(await cardShown({ state: "refused", savedBefore: false, removed: false, reportId })).toMatchObject({ card: "pending" });
  });

  it("shows the generic words, never saved, when the family or child is being deleted", async () => {
    expect(await cardShown({ state: "unavailable" })).toMatchObject({ card: null, confirmationRef: null });
  });
});
