import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { reportModel, type Grade, type Province, type ReportFacts } from "@/lib/assessment";
import { knowsUpTo, takeTest, type Script } from "@/lib/assessment/scripted-child";
import { reportAlert, reportEmail } from "@/lib/report-email";
import type { ReportView } from "@/lib/report-view";

const URL = "https://unicalearning.com/account/report/r-1?src=email";

function view(isRight: Script, { grade = 4, province = "BC", name = "Maya" }: { grade?: Grade; province?: Province; name?: string } = {}): ReportView {
  const { placement } = takeTest({ grade, province }, 1, isRight);
  return {
    id: "r-1",
    childName: name,
    province,
    completedAt: "2026-10-10T19:30:00Z",
    questions: 36,
    minutes: 34,
    model: reportModel(placement, { workReviews: [] }),
  };
}

describe("legacy results email", () => {
  it("links the owned report and describes its starting recommendation", () => {
    const measured = view(knowsUpTo(3));
    expect(measured.model.level.working).not.toBeNull();
    const message = reportEmail({ view: measured, parentName: "Priya Shah", url: URL });
    expect(message.subject).toBe("Maya's math results are ready");
    expect(message.text).toContain("Hi Priya,\n\nMaya's math placement report is ready.");
    expect(message.text).toContain(`See Maya's report: ${URL}\n\nThank you,`);
    expect(message.text).toContain("It shows where Maya should start");
    expect(message.html.match(/<a href="/g)).toHaveLength(1);
    // The Outlook for Windows button opens the same link.
    expect(new Set(message.html.match(/href="[^"]+"/g)).size).toBe(1);
  });

  it("links a legacy retake report without promising a starting recommendation", () => {
    const measured = view(knowsUpTo(3));
    const model = { ...measured.model, level: { ...measured.model.level, working: null } };
    const message = reportEmail({ view: { ...measured, model }, parentName: "Priya Shah", url: URL });

    expect(message.subject).toBe("Maya's math results are ready");
    expect(message.text).toContain(`Maya's math placement report is ready.\n\nSee Maya's report: ${URL}`);
    expect(message.html).toContain("Maya&#39;s math placement report is ready.</p>");
    expect(message.html).not.toContain("should start");
    expect(message.html.match(/<a href="/g)).toHaveLength(1);
    // The Outlook for Windows button opens the same link.
    expect(new Set(message.html.match(/href="[^"]+"/g)).size).toBe(1);
  });
});

describe("the alert to Savar for each finished test", () => {
  const alert = (over: Partial<Parameters<typeof reportAlert>[0]> = {}) =>
    reportAlert({
      view: view(knowsUpTo(3)),
      parent: { name: "Priya Shah", email: "priya@example.com" },
      url: URL,
      flags: [],
      completedInGrade: 12,
      parentEmail: { sent: true },
      ...over,
    });

  it("names the child, the grade and the working level in the subject", () => {
    expect(alert().subject).toBe("Test finished: Maya, grade 4, working at grade 3");
  });
  it("gives the grade, the working level, the flags and the link", () => {
    const { text } = alert();
    expect(text).toContain("School grade: 4 (BC)");
    expect(text).toContain("Working level: grade 3 (behind)");
    expect(text).toContain("Flags: none");
    expect(text).toContain(`Report: ${URL}`);
  });
  // #189, D-108: the alert does not read the start rules, so it promises no new test at once (a second unreliable test
  // within 30 days waits). State, not copy: the count shows, and nothing says the test is open at once.
  it("gives the reliability note's count, and names no retake time", () => {
    const v = view(knowsUpTo(3));
    const { text } = alert({ view: { ...v, model: { ...v.model, reliability: { veryFast: 12, answers: 36 } } } });
    expect(text).toContain("12 of 36");
    expect(text).not.toMatch(/(is|open) at once\./);
    expect(alert().text).not.toContain("12 of 36");
  });
  it("lists each flag in plain words (#71)", () => {
    const { text } = alert({
      flags: [
        { kind: "helped", answer: "a-little" },
        { kind: "too-fast", questionIds: ["s1-3", "s1-7", "up-2"], right: 2 },
        { kind: "pause-then-perfect", questionId: "s1-14", pauseMs: 250_000, rightBefore: 1 },
      ],
    });
    expect(text).toContain(
      'Flags: child answered "A little" to "Did anyone help?"; 3 answers under 3 seconds, 2 right (s1-3, s1-7, up-2); 4 min 10 s on s1-14, then 4 right in a row after 1 of 4 right before',
    );
  });
  it("gives the child's answer to \"Did anyone help?\", so \"No\" reads apart from a test that never asked", () => {
    expect(alert({ help: "no" }).text).toContain('Did anyone help?: "No"');
    expect(alert({ help: "a-little" }).text).toContain('Did anyone help?: "A little"');
    expect(alert({ help: null }).text).toContain("Did anyone help?: not asked");
  });
  it("says whether help is likely, so Savar knows the parent saw the warning", () => {
    expect(alert().text).toContain("Help likely: no");
    const v = view(knowsUpTo(3));
    expect(alert({ view: { ...v, model: { ...v.model, helpWarning: true } }, flags: [{ kind: "helped", answer: "yes" }] }).text).toContain(
      "Help likely: yes. The parent's report does not say so (D-305).",
    );
  });
  it("gives the number facts, or none; with the speed at every grade, as Savar is an admin", () => {
    expect(alert().text).toContain("Facts: none");
    const v = view(knowsUpTo(3));
    const facts: ReportFacts = { scope: "Addition and subtraction facts to 20", seconds: 60, answered: 12, correct: 12, secondsPerFact: 4.6, accuracy: "secure", speed: "needs-practice" };
    expect(alert({ view: { ...v, model: { ...v.model, facts } } }).text).toContain("Facts: 12 of 12 right (Secure), typically 4.6 seconds a fact (Needs practice)");
  });
  it("uses the stored filtered count rather than a separate raw count", () => {
    const v = view(knowsUpTo(4));
    expect(alert().text).toContain("Comparison: grade-level scale only (no measured cohort stored)");
    expect(alert({ view: { ...v, model: { ...v.model, comparison: { stage: "bands", n: 100, band: "upper" } } }, completedInGrade: 999 }).text)
      .toContain("Comparison: bands among Unica children (100 eligible children in grade 4)");
  });
  it("says the AI was off, so Savar reads the work in the admin area (#68)", () => {
    expect(alert({ ai: { on: false } }).text).toContain("AI review: off (no ASSESSMENT_OPENROUTER_API_KEY). The report has no AI comments and no AI text.");
  });
  it("says what the AI did: reviews, sure comments, failures, and the report text (#68)", () => {
    const on = { on: true, model: "claude-sonnet-5-5", pieces: 7, reviewed: 6, sure: 4, failed: 1, skipped: 0, saved: true } as const;
    expect(alert({ ai: { ...on, text: { kept: true } } }).text).toContain(
      "AI review (claude-sonnet-5-5): 7 pieces of work, 6 reviewed, 4 sure enough to show a comment, 1 failed or timed out. Report text: kept.",
    );
    expect(alert({ ai: { ...on, text: { kept: false, problem: "number", detail: "97" } } }).text).toContain("Report text: rejected (number: 97), so the report has only its plain sentences.");
    expect(alert({ ai: { ...on, failed: 0, skipped: 2, saved: false, text: { kept: false, problem: "failed", detail: "time is up" } } }).text).toContain(
      "AI review (claude-sonnet-5-5): 7 pieces of work, 6 reviewed, 4 sure enough to show a comment, 2 over the limit not reviewed. NOT STORED: the reviews are only in this report. Report text: failed (time is up), so the report has only its plain sentences.",
    );
  });
  it("says when the work could not be loaded for the AI (#68)", () => {
    const ai = { on: true, model: "claude-sonnet-5-5", pieces: 0, reviewed: 0, sure: 0, failed: 0, skipped: 0, saved: true, error: "answers: timeout", text: { kept: true } } as const;
    expect(alert({ ai }).text).toContain("AI review (claude-sonnet-5-5): the work could not be loaded (answers: timeout), so nothing was reviewed. Report text: kept.");
  });
  it("has no AI line for a report an earlier run built", () => {
    expect(alert().text).not.toContain("AI review");
  });
  it("says whether the parent got the report", () => {
    expect(alert().text).toContain("Parent email: sent to priya@example.com");
    expect(alert({ parentEmail: { sent: false, reason: "Resend answered 403" } }).text).toContain(
      "Parent email: NOT SENT (Resend answered 403). Send the report link by hand.",
    );
  });
  it("asks Savar to check an unknown delivery before sending again", () => {
    const text = alert({ parentEmail: { sent: false, reason: "response lost", uncertain: true } }).text;
    expect(text).toContain("Parent email: delivery UNKNOWN (response lost). Check delivery before sending again.");
    expect(text).not.toContain("NOT SENT");
  });
});

describe("the team report link", () => {
  it("includes a telephone link and the deck strategy in the team alert", () => {
    const v = view(knowsUpTo(3));
    const alert = reportAlert({ view: v, parent: { name: "Priya", email: "p@example.test", phone: "+16045550123" }, url: "https://example.test/admin/reports/r-1/deck", flags: [], parentEmail: { sent: true } });
    expect(alert.text).toContain("Phone: +16045550123");
    expect(alert.text).toContain("Call strategy:");
    expect(alert.html).toContain('href="tel:+16045550123"');
    expect(alert.html).toContain('href="https://example.test/admin/reports/r-1/deck"');
  });
});
