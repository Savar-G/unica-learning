import { describe, expect, it } from "vitest";
import { alertReasonText, readCardAlerts } from "@/lib/card-alerts";

// The admin's card alerts (UNI-360): plain words for each reason code, and the function's rows as the page reads them.

describe("card alerts", () => {
  it("says what happened in plain words, with the reason when it is known", () => {
    expect(alertReasonText("no-price")).toBe("The report no longer offered a plan when the card came back: the child's region has no price yet (for example a US state).");
    expect(alertReasonText("report-only")).toMatch(/check-in/);
    expect(alertReasonText(null)).toBe("The report no longer offered a plan when the card came back.");
    expect(alertReasonText("something-new")).toBe("The report no longer offered a plan when the card came back.");
  });

  it("reads the function's rows, with a name for a family or child with none", () => {
    expect(readCardAlerts([{
      alert_id: "a1", alert_at: "2026-12-06T18:00:00Z", alert_parent: "p1", alert_child: "c1", alert_card: "card1", parent_name: " ", child_name: "Asha",
      session_id: "cs_1", setup_intent: null, alert_reason: "offer_ended", alert_detail: "no-price", alert_resolved_at: null,
    }])).toEqual([{
      id: "a1", at: "2026-12-06T18:00:00Z", parentId: "p1", childId: "c1", cardId: "card1", parentName: "Family", childName: "Asha",
      session: "cs_1", setupIntent: null, reason: "offer_ended", detail: "no-price", resolvedAt: null,
    }]);
  });
});
