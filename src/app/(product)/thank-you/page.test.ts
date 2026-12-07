import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { RecordedCard } from "@/lib/saved-card";

// /thank-you after Stripe's card page from a report (UNI-360): "saved" only when the site recorded the card. A record
// that did not finish shows the pending state, and a card the report no longer offers shows the refused state.

vi.mock("server-only", () => ({}));
const recorded = vi.hoisted(() => ({ value: { state: "saved", plan: "one" } as RecordedCard }));
vi.mock("@/lib/next-step-server", () => ({ recordCardSaved: vi.fn(async () => recorded.value) }));
vi.mock("@/lib/stripe", () => ({
  REPORT_SOURCE: "report",
  stripe: () => ({ checkout: { sessions: { retrieve: async () => ({
    id: "cs_test_aaaaaaaaaaaa", mode: "setup", status: "complete", created: 1, customer: "cus_1", client_reference_id: "card-a",
    metadata: { ref: "card-a", plan: "one", price: "79.99", source: "report" },
    setup_intent: { id: "seti_1", status: "succeeded", customer: "cus_1" },
  }) } } }),
}));

const { default: ThankYou } = await import("./page");

async function cardShown(state: RecordedCard) {
  recorded.value = state;
  const page = await ThankYou({ searchParams: Promise.resolve({ session_id: "cs_test_aaaaaaaaaaaa", from: "report" }) } as never) as ReactElement<{ children: ReactElement<{ card: string; confirmationRef: string | null; path: string }> }>;
  return page.props.children.props;
}

describe("the thank-you page for a report's card", () => {
  it("says saved only when the site recorded the card", async () => {
    expect(await cardShown({ state: "saved", plan: "one" })).toMatchObject({ card: "saved", confirmationRef: "card-a", path: "report" });
  });

  it("shows the pending state, never saved, when the record's result is unknown", async () => {
    expect(await cardShown({ state: "unknown" })).toMatchObject({ card: "pending", confirmationRef: null });
  });

  it("shows the refused state when the report no longer offers the plan", async () => {
    expect(await cardShown({ state: "refused", savedBefore: false })).toMatchObject({ card: "refused", confirmationRef: null });
  });

  it("does not say saved for a second session's card the report refused, while the first card stays saved", async () => {
    expect(await cardShown({ state: "refused", savedBefore: true })).toMatchObject({ card: "not_added", confirmationRef: null });
  });
});
