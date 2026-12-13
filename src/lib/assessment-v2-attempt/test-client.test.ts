import { afterEach, expect, it, vi } from "vitest";
import { previewReportRoute } from "./report-route";
import { previewReport, readAttemptView, saveReport, sendResumeLink, startAttempt, submitAnswer } from "./test-client";
import type { V2PreviewInput } from "../assessment-v2-report/view";

const attemptId = "11111111-2222-4333-8444-555555555555";
const ref = { attemptId, token: "t".repeat(43) };
const region = { country: "CA", subdivision: "BC" } as const;
const answer = { questionId: "q1", boxes: ["3"], timeMs: 10, awayCount: 0, awayMs: 0 };
const account = { parentId: "p", email: "parent@example.test" };
const save = () => saveReport(ref, { firstName: "Test", region, goals: { goal: "catch_up" } }, account);
const resumeUntil = "2026-12-06T12:00:00.000Z";
const question = { levelId: "L3", topicId: "3-1", form: "number", boxesCount: 1, lowestTerms: false, question: { id: "q1", prompt: "1 + 2" } };
const open = { attemptId, grade: 3, status: "in_progress", answeredCount: 0, twoBoxAnswered: 0, resumeUntil, question };
const input: V2PreviewInput = {
  attemptId, grade: 3, regionLabel: null, completedAt: resumeUntil, answeredCount: 1, minutes: 1, reportOnly: false,
  levels: [{ levelId: "L3", levelName: "3" }], topicTitles: { "3-1": "Addition" },
  result: { status: "clear", rulesVersion: "test", start: null, cutStep: null, rootCauseStatus: "not-needed",
    gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [{ levelId: "L3", topicId: "3-1", questionId: "q1", right: true }] },
};
const calls = {
  start: () => startAttempt(3), read: () => readAttemptView(ref), answer: () => submitAnswer(ref, answer),
  resume: () => sendResumeLink(ref, account.email), preview: () => previewReport(ref, region), claim: save,
};

afterEach(() => { vi.unstubAllGlobals(); });

for (const [name, call] of Object.entries(calls)) {
  it.each([{}, [], { status: "completed" }].map(body => ({ body })))(
    name + " rejects malformed success $body", async ({ body }) => {
      const status = name === "start" ? 201 : 200;
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
      await expect(call()).resolves.toMatchObject({ ok: false, error: "bad_reply", status });
      expect(fetch).toHaveBeenCalledTimes(1);
    });
}

it("accepts a start only for the requested grade with a usable question and token", async () => {
  const started = { ...open, token: ref.token };
  for (const body of [open, { ...started, token: "short" }, { ...started, grade: 4 }, { ...started, attemptId: "" }, { ...started, question: { ...question, boxesCount: 2 } },
    { ...started, question: { ...question, question: { id: "q" } } }, { ...started, question: { ...question, form: "unknown" } }]) {
    vi.stubGlobal("fetch", async () => Response.json(body, { status: 201 }));
    expect(await calls.start()).toMatchObject({ ok: false, error: "bad_reply" });
  }
  vi.stubGlobal("fetch", async () => Response.json(started));
  expect(await calls.start()).toMatchObject({ ok: false, error: "bad_reply", status: 200 });
  vi.stubGlobal("fetch", async () => Response.json(started, { status: 201 }));
  expect(await calls.start()).toEqual({ ok: true, body: started });
});

it("rejects a response for another attempt or a damaged nested result, and preserves real errors", async () => {
  const done = { ...open, status: "completed", completedAt: resumeUntil, result: input.result };
  const claim = { attemptId, childId: "child", alreadyClaimed: false, reportOnly: false, reportPath: "/account/report/" + attemptId };
  for (const [call, body] of [
    [calls.read, { ...open, attemptId: "different" }], [calls.answer, { ...done, result: {} }],
    [calls.preview, { status: "found", input: { ...input, result: { ...input.result, levelEvidence: [null] } } }],
    [save, { ...claim, attemptId: "different" }], [save, { ...claim, reportPath: "/account" }], [calls.resume, { ok: true, resumeUntil: "no" }],
  ] as const) {
    vi.stubGlobal("fetch", async () => Response.json(body));
    expect(await call()).toMatchObject({ ok: false, error: "bad_reply" });
  }
  vi.stubGlobal("fetch", async () => new Response("not JSON"));
  expect(await calls.read()).toMatchObject({ ok: false, error: "bad_reply" });
  vi.stubGlobal("fetch", async () => Response.json({ error: "signup_paused" }, { status: 409 }));
  expect(await calls.start()).toMatchObject({ ok: false, error: "signup_paused", status: 409 });
  for (const [call, body] of [[calls.read, open], [calls.answer, done], [calls.resume, { ok: true, resumeUntil }], [save, claim]] as const) {
    vi.stubGlobal("fetch", async () => Response.json(body));
    expect(await call()).toEqual({ ok: true, body });
  }
});

it("decodes the preview handler's actual HTTP response", async () => {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => previewReportRoute(
    new Request(new URL(url, "https://example.test"), init), attemptId, async () => ({ open: true, parentId: null }),
    async () => ({ status: "found", input }),
  ));
  expect(await calls.preview()).toEqual({ ok: true, body: { status: "found", input } });
});

it("sends the phone number only in the claim body, normalized by the server", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ attemptId, childId: "c1", alreadyClaimed: false, reportOnly: false, reportPath: `/account/report/${attemptId}` })));
  await saveReport(ref, { firstName: " Test ", region, goals: { goal: "catch_up" }, phone: "+16045550123" }, account);
  const [, init] = vi.mocked(fetch).mock.calls[0];
  expect(JSON.parse(String(init?.body))).toMatchObject({ firstName: "Test", phone: "+16045550123", accountId: "p" });
  await saveReport(ref, { firstName: "Test", region, goals: { goal: "catch_up" } }, account);
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))).not.toHaveProperty("phone");
});
