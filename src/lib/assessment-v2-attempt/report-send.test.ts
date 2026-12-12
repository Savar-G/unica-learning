import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  const owner = { attemptId: id, parentId, childId };
  const account = { email };
  const loadReport = vi.fn<SavedReportEmailDeps["loadReport"]>();
  const confirmedEmail = vi.fn<SavedReportEmailDeps["confirmedEmail"]>();
  // The attempt's one report email, as the results_email_* columns hold it: free, held by one send, or sent.
  let lease: { state: "free" } | { state: "held"; at: string } | { state: "sent"; emailId: string };
  let clock = 0;
  const hold = vi.fn<SavedReportEmailDeps["hold"]>(async () => {
    if (lease.state !== "free") return null;
    const at = new Date(++clock).toISOString();
    lease = { state: "held", at };
    return at;
  });
  const settle = vi.fn<SavedReportEmailDeps["settle"]>(async (_owner, held, emailId) => {
    if (lease.state !== "held" || lease.at !== held) return;
    lease = emailId ? { state: "sent", emailId } : { state: "free" };
  });
  // The transport asks admit last, as every transport does; a no is "refused" and nothing goes.
  let outcome: "sent" | "refused" | "unknown";
  const delivered: { to: string; subject: string }[] = [];
  const send = vi.fn<SavedReportEmailDeps["send"]>(async (message, options) => {
    if (!(await options?.options?.admit?.() ?? true)) return { status: "refused", error: "not admitted" };
    if (outcome === "refused") return { status: "refused", error: "provider said no" };
    delivered.push({ to: message.to, subject: message.subject });
    return outcome === "sent" ? { status: "sent", emailId: "mail-id" } : { status: "unknown", error: "timeout" };
  });
  const deps = { loadReport, confirmedEmail, hold, settle, send };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    lease = { state: "free" };
    outcome = "sent";
    delivered.length = 0;
    loadReport.mockReset().mockResolvedValue(saved);
    confirmedEmail.mockReset().mockResolvedValue(email);
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads the saved report, holds the one report email, and checks the confirmed Auth email last before the provider", async () => {
    await emailSavedReport(owner, account, origin, deps);
    expect(loadReport).toHaveBeenCalledWith(parentId, id);
    expect(hold).toHaveBeenCalledWith(owner);
    expect(loadReport).toHaveBeenCalledBefore(hold);
    expect(hold).toHaveBeenCalledBefore(confirmedEmail);
    expect(confirmedEmail).toHaveBeenCalledWith(parentId, id);
    const [message] = send.mock.calls[0];
    expect(message.to).toBe(email);
    expect(message.log).toEqual({ kind: "assessment_v2_report", parentId, childId });
    expect(message.subject).toBe("Asha's math placement report");
    expect(message.text).toContain(saved.view.headline);
    expect(message.text).toContain(`${origin}/account/report/${id}`);
    expect(delivered).toHaveLength(1);
    expect(lease).toEqual({ state: "sent", emailId: "mail-id" });
  });

  it("keeps the level together in the saved report HTML headline and uses ordinary spaces in text", async () => {
    loadReport.mockResolvedValue({
      ...saved,
      view: {
        ...saved.view, status: "clear", headline: "Passed Level 8.",
        workingLevelLabel: null, startTopicLabel: null,
      },
    });
    await emailSavedReport(owner, account, origin, deps);
    const [message] = send.mock.calls[0];
    expect(message.html).toContain(">Passed Level\u00a08.<br>");
    expect(message.text).toContain("\n\nPassed Level 8.\n\n");
  });

  it("sends nothing when the results email already holds or sent the attempt's report email", async () => {
    for (const taken of [{ state: "held" as const, at: "results" }, { state: "sent" as const, emailId: "results-id" }]) {
      lease = taken;
      await emailSavedReport(owner, account, origin, deps);
      expect(send).not.toHaveBeenCalled();
      expect(lease).toEqual(taken);
    }
  });

  it("sends once however many times it runs: a second run finds the hold sent", async () => {
    await emailSavedReport(owner, account, origin, deps);
    await emailSavedReport(owner, account, origin, deps);
    await Promise.all([emailSavedReport(owner, account, origin, deps), emailSavedReport(owner, account, origin, deps)]);
    expect(delivered).toHaveLength(1);
  });

  it.each([null, "changed@example.test"])("delivers nothing and releases the hold when the latest confirmed Auth email is %s", async (liveEmail) => {
    confirmedEmail.mockResolvedValue(liveEmail);
    await emailSavedReport(owner, account, origin, deps);
    expect(delivered).toEqual([]);
    expect(lease).toEqual({ state: "free" });
  });

  it.each(["deleted report", "family deletion started"])("delivers nothing after %s", async (which) => {
    if (which === "deleted report") loadReport.mockResolvedValue(null);
    else confirmedEmail.mockResolvedValue(null);
    await emailSavedReport(owner, account, origin, deps);
    expect(delivered).toEqual([]);
    expect(lease).toEqual({ state: "free" });
  });

  it("skips email when the child's deletion is queued before the background send", async () => {
    // The report can still load while the deletion is pending. The hold (and the final lookup) deny delivery.
    hold.mockResolvedValueOnce(null);
    await emailSavedReport(owner, account, origin, deps);
    expect(loadReport).toHaveBeenCalledWith(parentId, id);
    expect(send).not.toHaveBeenCalled();
  });

  it("releases the hold after a refused send, and keeps it after an unknown outcome so nothing sends a second", async () => {
    outcome = "refused";
    await emailSavedReport(owner, account, origin, deps);
    expect(lease).toEqual({ state: "free" });
    expect(console.warn).toHaveBeenCalledWith("[assessment v2] report email not sent", id);

    outcome = "unknown";
    await emailSavedReport(owner, account, origin, deps);
    expect(lease.state).toBe("held");
    await emailSavedReport(owner, account, origin, deps);
    expect(delivered).toHaveLength(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("never releases the hold of a sent email when recording its id fails", async () => {
    settle.mockRejectedValueOnce(new Error("network"));
    await emailSavedReport(owner, account, origin, deps);
    expect(settle).toHaveBeenCalledExactlyOnceWith(owner, expect.any(String), "mail-id");
    expect(lease.state).toBe("held");
  });

  it("keeps a saved report open when the report cannot load", async () => {
    loadReport.mockRejectedValue(new Error("down"));
    await expect(emailSavedReport(owner, account, origin, deps)).resolves.toBeUndefined();
    expect(hold).not.toHaveBeenCalled();
  });
});
