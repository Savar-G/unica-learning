import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardEvidence } from "@/lib/saved-card";

// The live offer check (UNI-346): before a confirmed card is recorded, the report it was saved from is asked again, by
// the decision the card routes use. The v2 attempt and child reads are seams; the card row and v1 report are rows.
vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  card: { parent_id: "parent-1", child_id: "child-1", report_id: null as string | null, card_saved_at: null as string | null } as Record<string, unknown> | null,
  cardError: false,
  report: null as Record<string, unknown> | null,
  attempt: null as Record<string, unknown> | null,
  child: null as Record<string, unknown> | null,
  readFails: false,
}));

vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({
  supabaseAssessmentV2Store: () => ({
    readAttempt: async () => {
      if (state.readFails) throw new Error("attempt read failed");
      return state.attempt && { attempt: state.attempt };
    },
  }),
}));
vi.mock("@/lib/assessment-v2-report/server", () => ({ supabaseV2ChildReader: () => async () => state.child }));

const { cardOffer } = await import("./card-offer-server");

const admin = {
  from: (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => table === "card_setups"
        ? (state.cardError ? { data: null, error: { message: "down" } } : { data: state.card, error: null })
        : { data: state.report, error: null },
    };
    return query;
  },
} as unknown as Parameters<typeof cardOffer>[0];

const evidence = (metadata: Record<string, string>): CardEvidence => ({ ref: "card-1", customer: "cus_1", savedFor: null, savedAt: "2026-12-05T20:00:00.000Z", metadata });
const placed = { status: "placed", start: { levelId: "l4", topicId: "4-2" } };
const child = (country: string | null, province: string) => ({ firstName: "Kai", province, country, subdivision: null, postal: null, timeZone: null });

beforeEach(() => {
  state.card = { parent_id: "parent-1", child_id: "child-1", report_id: null, card_saved_at: null };
  state.cardError = false;
  state.report = null;
  state.attempt = { id: "attempt-1", parentId: "parent-1", childId: "child-1", status: "completed", result: placed, reportOnly: false, grade: 4 };
  state.child = child("CA", "BC");
  state.readFails = false;
});

describe("a v2 card", () => {
  it.each([
    ["a Canadian child", child("CA", "other"), "offered"],
    ["a child with a named v1 province and no country", child(null, "ON"), "offered"],
    ["a child moved to the United States", child("US", "other"), "not_offered"],
    ["a child with no region", child(null, "other"), "not_offered"],
  ])("asks the report's purchase decision now: %s is %s", async (_name, now, answer) => {
    state.child = now;
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe(answer);
  });

  it("is not offered for another child's attempt, a Clear result or a check-in", async () => {
    state.attempt = { ...state.attempt, childId: "child-2" };
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("not_offered");
    state.attempt = { ...state.attempt, childId: "child-1", result: { status: "clear", start: null } };
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("not_offered");
    state.attempt = { ...state.attempt, result: placed, reportOnly: true };
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("not_offered");
  });

  it("stays offered for a row already saved: its decision was taken when it was recorded", async () => {
    state.card = { ...state.card, card_saved_at: "2026-12-01T00:00:00.000Z" };
    state.child = child("US", "other");
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("offered");
  });

  it("is unknown when the card row cannot be read or is not there, and a failed attempt read throws to the caller", async () => {
    state.cardError = true;
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("unknown");
    state.cardError = false;
    state.card = null;
    expect(await cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).toBe("unknown");
    state.card = { parent_id: "parent-1", child_id: "child-1", report_id: null, card_saved_at: null };
    state.readFails = true;
    await expect(cardOffer(admin)(evidence({ v2_attempt_id: "attempt-1" }))).rejects.toThrow("attempt read failed");
  });
});

describe("a v1 card", () => {
  it("follows the stored v1 report's call to action", async () => {
    state.report = { child_id: "child-1", cta: "card" };
    expect(await cardOffer(admin)(evidence({ report_id: "report-1" }))).toBe("offered");
    state.report = { child_id: "child-1", cta: "waitlist" };
    expect(await cardOffer(admin)(evidence({ report_id: "report-1" }))).toBe("not_offered");
    state.report = null;
    expect(await cardOffer(admin)(evidence({ report_id: "report-1" }))).toBe("not_offered");
  });

  it("is offered as before for a row that names no report", async () => {
    expect(await cardOffer(admin)(evidence({}))).toBe("offered");
  });
});
