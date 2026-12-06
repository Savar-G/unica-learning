import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedV2Report } from "@/lib/assessment-v2-report/server";
import type { V2PreviewInput } from "@/lib/assessment-v2-report/view";
import { previewReportRoute } from "./report-route";
import { emailSavedReport, type SavedReportEmailDeps } from "./report-send";

const id = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222222";
const childId = "33333333-3333-4333-8333-333333333333";
const origin = "https://unicalearning.test";
const email = "parent@example.test";
const profile = { firstName: "Asha", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up", feeling: "okay", help: "parent" } };
const opened = async () => ({ open: true, parentId: null });
const request = (body: unknown) => new Request(`${origin}/api/assessment-v2/attempts/${id}/report`, {
  method: "POST", headers: { authorization: "Bearer attempt-token" }, body: JSON.stringify(body),
});
const saved: LoadedV2Report = {
  attemptId: id, childId, purchase: { kind: "none", reason: "no-price" }, province: "BC", regionKnown: true,
  view: {
    attemptId: id, childName: "Asha", grade: 4, dateLabel: "December 5, 2026", regionLabel: "British Columbia",
    status: "placed", verdict: "on", headline: "Level 4 looks like the right place for Asha to start.",
    subline: "Level 4 matches Asha's school grade (Grade 4).", workingLevelLabel: "Level 4", startTopicLabel: "Place value",
    earlySignNote: null, whereText: "Start with place value.", gaps: [], gapsNote: "No earlier gaps stood out.", levelFacts: [], factsLine: "20 questions answered", reportOnlyNote: null,
  },
};

describe("the read-only report preview", () => {
  const { attemptId, grade, regionLabel } = saved.view;
  const input = { attemptId, grade, regionLabel, completedAt: "2026-12-05T19:00:00Z", answeredCount: 20, minutes: 9, reportOnly: false,
    result: { status: "clear" as const }, levels: [], topicTitles: {} } as unknown as V2PreviewInput;

  it("refuses the child's first name, the goals, and the old delivery fields before any claim (D-348)", async () => {
    const load = vi.fn();
    for (const extra of [{ firstName: "Asha" }, { goals: profile.goals }, { email: "typo@example.test" }, { account: { parentId, email } }]) {
      const res = await previewReportRoute(request({ region: profile.region, ...extra }), id, opened, load);
      expect(res.status).toBe(400);
      expect((await res.json()).message).toBe(`Unknown field: ${Object.keys(extra)[0]}.`);
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("refuses any field nested in the region besides the country and the subdivision", async () => {
    const load = vi.fn();
    const res = await previewReportRoute(request({ region: { country: "CA", subdivision: "BC", firstName: "Kai" } }), id, opened, load);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Unknown field: region.firstName.");
    expect(load).not.toHaveBeenCalled();
  });

  it("returns the nameless report input by token from the region alone", async () => {
    const load = vi.fn(async () => ({ status: "found" as const, input }));
    const res = await previewReportRoute(request({ region: profile.region }), id, opened, load);
    expect(load).toHaveBeenCalledWith(id, "attempt-token", { country: "CA", subdivision: "BC", province: "BC" });
    const body = await res.json();
    expect(body).toEqual({ status: "found", input });
    expect(JSON.stringify(body)).not.toContain("childName");
  });
});

describe("assessment_v2_report after a save", () => {
  const claim = { ok: true as const, attemptId: id, childId, alreadyClaimed: false, reportOnly: false, reportPath: `/account/report/${id}` };
  const account = { parentId, email };
  const loadReport = vi.fn<SavedReportEmailDeps["loadReport"]>();
  const confirmedEmail = vi.fn<SavedReportEmailDeps["confirmedEmail"]>();
  const send = vi.fn<SavedReportEmailDeps["send"]>();
  const deps = { loadReport, confirmedEmail, send };

  beforeEach(() => {
    vi.resetAllMocks();
    loadReport.mockResolvedValue(saved);
    confirmedEmail.mockResolvedValue(email);
    send.mockResolvedValue({ status: "sent", emailId: "mail-id" });
  });

  it("reads the saved report and refreshes the confirmed Auth email immediately before delivery", async () => {
    await emailSavedReport(claim, account, origin, deps);
    expect(loadReport).toHaveBeenCalledWith(parentId, id);
    expect(confirmedEmail).toHaveBeenCalledWith(parentId, id);
    expect(loadReport).toHaveBeenCalledBefore(confirmedEmail);
    expect(confirmedEmail).toHaveBeenCalledBefore(send);
    const [message] = send.mock.calls[0];
    expect(message.to).toBe(email);
    expect(message.log).toEqual({ kind: "assessment_v2_report", parentId, childId });
    expect(message.subject).toBe("Asha's math placement report");
    expect(message.text).toContain(saved.view.headline);
    expect(message.text).toContain(`${origin}/account/report/${id}`);
  });

  it.each([null, "changed@example.test"])("skips delivery when the latest confirmed Auth email is %s", async (liveEmail) => {
    confirmedEmail.mockResolvedValue(liveEmail);
    await emailSavedReport(claim, account, origin, deps);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["deleted report", "family deletion started"])("skips delivery after %s", async (which) => {
    if (which === "deleted report") loadReport.mockResolvedValue(null);
    else confirmedEmail.mockResolvedValue(null);
    await emailSavedReport(claim, account, origin, deps);
    expect(send).not.toHaveBeenCalled();
  });

  it("skips email when the child's deletion is queued before the background send", async () => {
    // The report can still load while the deletion is pending. The final lookup denies delivery.
    let childDeletionQueued = false;
    confirmedEmail.mockImplementation(async () => childDeletionQueued ? null : email);
    const backgroundSend = () => emailSavedReport(claim, account, origin, deps);
    childDeletionQueued = true;
    await backgroundSend();
    expect(loadReport).toHaveBeenCalledWith(parentId, id);
    expect(confirmedEmail).toHaveBeenCalledWith(parentId, id);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a saved report open when delivery fails and never resends on an idempotent claim", async () => {
    send.mockResolvedValue({ status: "refused", error: email });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await emailSavedReport(claim, account, origin, deps);
      await emailSavedReport({ ...claim, alreadyClaimed: true }, account, origin, deps);
      expect(send).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith("[assessment v2] report email outcome", id, "refused");
    } finally {
      warn.mockRestore();
    }
  });
});
