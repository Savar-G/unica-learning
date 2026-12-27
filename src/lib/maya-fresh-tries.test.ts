import { createClient } from "@supabase/supabase-js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";
import type { Database } from "@/lib/database";
import { createTextSession } from "@/lib/maya-text";
import { liveSession, type LiveSession } from "@/lib/maya-live";
import { freshTries, newLiveReport, type FreshCall, type LiveEventKind, type LiveReport } from "@/lib/maya-live-report";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
import { liveStats } from "@/lib/maya-call-server";
import { LiveOverview } from "@/components/admin-maya-live";

const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
const none = { helped: 0, offered: 0, right: 0, wrong: 0, assisted: 0, unclear: 0, silent: 0, again: 0, unhelped: 0 };

async function spoken(talk: (live: LiveSession) => void, helped = true): Promise<FreshCall> {
  let now = Date.UTC(2026, 11, 22, 16);
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: SAMPLE_PACKAGES["add-27-39"], model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 3 };
  const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await live.start();
  if (helped) live.say("Try adding from the right.");
  live.hear("66");
  live.say("Yes, 66.");
  talk(live);
  live.close("maya_closed");
  const { live: report, outcome, startedAt, endedAt } = await live.finish();
  return { live: report, outcome, startedAt, endedAt };
}
const offer = (live: LiveSession) => { live.say("Want to try 18 plus 5?"); live.replied(); };

describe("easier questions after help, from spoken lessons", () => {
  it.each<[string, (live: LiveSession) => void, Partial<typeof none>]>([
    ["a right first try", (live) => { offer(live); live.hear("23"); }, { offered: 1, right: 1 }],
    ["a wrong first try, also when a right answer follows", (live) => { offer(live); live.hear("22"); live.say("How did you get that?"); live.hear("23"); }, { offered: 1, wrong: 1 }],
    ["a right answer after a hint", (live) => { offer(live); live.say("Move 2 from the 5 to the 18."); live.hear("23"); }, { offered: 1, assisted: 1 }],
    ["a hint with no reply", (live) => { offer(live); live.say("Move 2 from the 5 to the 18."); }, { offered: 1, silent: 1 }],
    ["a right answer after an unclear one", (live) => { offer(live); live.hear("22 or 23."); live.hear("23"); }, { offered: 1, unclear: 1 }],
    ["a right answer the child then changes", (live) => { offer(live); live.hear("23"); live.hear("No, 22."); }, { offered: 1, unclear: 1 }],
    ["a child who does not want to", (live) => { offer(live); live.hear("I don't want to"); }, { offered: 1, unclear: 1 }],
    ["no reply", offer, { offered: 1, silent: 1 }],
    ["no offer", () => {}, {}],
  ])("sorts %s", async (_, talk, want) => {
    expect(freshTries([await spoken(talk)])).toEqual({ ...none, helped: 1, ...want });
  });

  it("leaves out an offer after the child solved the workbook question alone", async () => {
    expect(freshTries([await spoken((live) => { offer(live); live.hear("23"); }, false)])).toEqual({ ...none, unhelped: 1 });
    expect(freshTries([await spoken(() => {}, false)])).toEqual(none);
  });
});

const START = "2026-12-22T16:00:00.000Z";
const day = (n: number) => new Date(Date.parse(START) + n * 86_400_000).toISOString();
const saved = (kinds: LiveEventKind[], more: Partial<FreshCall> = {}, fresh?: LiveReport["fresh"]): FreshCall => ({
  live: { ...newLiveReport("m", "v", "c"), events: kinds.map((kind) => ({ at: 1, kind })), ...(fresh ? { fresh } : {}) },
  outcome: { reason: "solved", assistance: "hint" } as never, startedAt: START, endedAt: START, lines: { childTurns: 1, mayaTurns: 1 }, ...more,
});
const right: LiveEventKind[] = ["fresh_offered", "fresh_right"];

describe("easier questions after help, from saved calls", () => {
  it("counts only the first call a child has about one question, in any order of rows", () => {
    const first = saved(["fresh_offered", "fresh_wrong"], { childId: "a", questionHash: "q" });
    const second = saved(right, { childId: "a", questionHash: "q", startedAt: day(2) });
    for (const rows of [[first, second], [second, first]]) expect(freshTries(rows)).toEqual({ ...none, helped: 1, offered: 1, wrong: 1, again: 1 });
    for (const more of [{ childId: "b" }, { questionHash: "other" }]) expect(freshTries([first, { ...second, ...more }])).toMatchObject({ helped: 2, right: 1, wrong: 1, again: 0 });
  });

  it("treats an earlier call as seen even without an offer or a report, but not one that never started", () => {
    const later = saved(right, { childId: "a", questionHash: "q", startedAt: day(2) });
    const broken = saved([], { childId: "a", questionHash: "q", outcome: { reason: "technical_issue", assistance: "independent" } as never });
    expect(freshTries([later, broken])).toEqual({ ...none, again: 1 });
    expect(freshTries([later, { ...broken, live: undefined }])).toEqual({ ...none, again: 1 });
    expect(freshTries([later, { ...broken, startedAt: null }])).toMatchObject({ right: 1, again: 0 });
  });

  it("does not guess when the record is short", () => {
    expect(freshTries([saved(["fresh_offered"])])).toEqual({ ...none, helped: 1, offered: 1, unclear: 1 });
    expect(freshTries([saved([], {}, { helped: false, tried: true, right: true })])).toEqual({ ...none, helped: 1, offered: 1, unclear: 1 });
    expect(freshTries([saved(right, { outcome: null })])).toEqual({ ...none, unhelped: 1 });
    expect(freshTries([saved([], { outcome: { reason: "child_stopped", assistance: "hint" } as never })])).toEqual(none);
  });
});

it("shows tries, offers and missing answers apart on the calls page", () => {
  const rows = [saved(right), saved(["fresh_offered", "fresh_wrong"]), saved(["fresh_offered"], {}, { helped: true, tried: false, right: false }), saved([]), saved(right, { outcome: { reason: "solved", assistance: "independent" } as never })];
  const show = (calls: FreshCall[]) => renderToStaticMarkup(createElement(LiveOverview, { calls: calls.map((c, i) => ({ ...c, id: String(i) })), capped: false, days: 30 }));
  const html = show(rows);
  expect(html).toContain("<dt>Easier question right, in calls with help</dt><dd><b>1 of 2</b>");
  expect(html).toContain("This does not show lasting learning.");
  expect(html).toContain("Children got the workbook answer in 4 calls with help recorded at some point. Maya offered the easier question in 3 and did not in 1. Of those offers: 1 right alone, 1 wrong alone, 0 with help or more talk before a clear answer, 0 with an unclear or changed answer, 1 with no answer attempt recorded. Left out: 1 offer with no help recorded in the call.");
  expect(show([saved([])])).toContain("No clear first try alone yet");
  expect(show([saved([], { outcome: { reason: "solved", assistance: "independent" } as never })])).not.toContain("Children got the workbook answer");
});

it("reads who called and which question from the calls it already loads", async () => {
  let select = "";
  const fetch = async (input: RequestInfo | URL) => {
    select = new URL(String(input instanceof Request ? input.url : input)).searchParams.get("select")!;
    return Response.json([{ id: "1", child_id: "a", question_hash: "q", started_at: START, ended_at: START, child_turns: 1, maya_turns: 1, live: saved(right).live, outcome: saved(right).outcome }]);
  };
  const db = createClient<Database>("https://example.com", "test", { global: { fetch: fetch as typeof globalThis.fetch } });
  const { rows } = await liveStats({ db, userId: "admin", email: "admin@example.invalid" } as AdminSession, new Date(START), []);
  expect(select.split(",").map((x) => x.trim())).toEqual(expect.arrayContaining(["child_id", "question_hash:trace->question->>hash"]));
  expect(rows[0]).toMatchObject({ childId: "a", questionHash: "q" });
  expect(freshTries(rows)).toMatchObject({ helped: 1, right: 1 });
});
