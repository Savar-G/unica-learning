import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES as rules, validateRules } from "@/lib/assessment-v2";
import { setProductObserver } from "@/lib/product-monitoring";
import type { Database } from "@/lib/database";
import { supabaseAssessmentV2Store, ANSWER_PAGE_ROWS } from "./supabase-store";
import { readAttemptRoute, submitAnswerRoute } from "./routes";
import { replayAttempt } from "./replay";
import { hashAttemptToken } from "./token";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { testPin } from "./stored-placement.fixtures";

vi.mock("server-only", () => ({}));

const id = "11111111-2222-4333-8444-555555555555";
const now = "2026-12-10T11:00:00Z";
const pin = testPin(3);
const attempt = { id, grade: 3, seed: 7, access_token_hash: hashAttemptToken("token"), status: "in_progress", started_at: now, resume_until: now,
  rules_version: rules.version, rules, ladder_versions: [pin], flags: null, facts_text: null };
const answer = (position: number) => ({ position, level_id: "L3", topic_id: "3-1", question_id: "q" + position, boxes: ["1"],
  right: true, time_ms: 1, away_ms: 0, away_count: 0, answered_at: now });

function fixture(patch: Record<string, unknown> = {}, page: (before: number) => unknown = () => []) {
  const writes: string[] = [];
  const db = createClient<Database>("https://example.invalid", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method !== "GET") { writes.push(url.pathname); return Response.json(false); }
      return Response.json(url.pathname.endsWith("/assessment_v2_attempts") ? [{ ...attempt, ...patch, assessment_v2_answers: page(Infinity) }]
        : page(Number(url.searchParams.get("position")?.replace("lt.", ""))));
    } },
  });
  return { store: supabaseAssessmentV2Store(db), writes };
}

describe("placement checkpoints", () => {
  it.each([
    { topicCheck: [] },
    { topicCheck: [{ questions: 3, masteredAt: 4 }] },
    { topicCheck: [{ questions: 3, masteredAt: 3, moreAt: 1 }, { questions: 2, masteredAt: 2 }] },
    { topicCheck: [{ questions: 3, masteredAt: 3, moreAt: 1 }, { questions: 5, masteredAt: 4 }] },
    { topicCheck: [{ questions: 3, masteredAt: 3, moreAt: 2, stopAtWrong: 1 }, ...rules.topicCheck.slice(1)] },
    { topicCheck: [{ questions: 3, masteredAt: 3, moreAt: 3 }, ...rules.topicCheck.slice(1)] },
    { topicCheck: [{ questions: 3, masteredAt: 2 }, { questions: 5, masteredAt: 4 }] },
    { topicCheck: [{ questions: 3, masteredAt: 3, moreAt: 2 }] },
    { version: "" }, { runRootCause: "yes" }, { probeKeyTopics: 1.5 },
    { topicCheck: [null] }, { topicCheck: [{ questions: 2, masteredAt: 1, stopAtWrong: 0 }] },
    { probeFailWrong: 4 }, { liveLevels: { lower: 6, upper: 3 } },
  ])("rejects unreachable or contradictory rules $topicCheck", patch => {
    expect(() => validateRules({ ...rules, ...patch })).toThrow();
  });

  it("allows a reachable continuation after zero correct answers", () => {
    expect(() => validateRules({ ...rules, topicCheck: [{ questions: 1, masteredAt: 1, moreAt: 0 }, { questions: 3, masteredAt: 2 }] })).not.toThrow();
  });
});

describe("stored attempts", () => {
  it.each([ANSWER_PAGE_ROWS, 300])("reads every answer when the server stops at %i rows and accepts both historical ladder formats", async cap => {
    const answers = Array.from({ length: ANSWER_PAGE_ROWS + 1 }, (_, i) => answer(i));
    const version = rules.version + "/levels-3-3";
    for (const patch of [{}, { rules_version: version, rules: { ...rules, version, liveLevels: { lower: 3, upper: 3 } } }]) {
      const { store } = fixture(patch, before => answers.filter(row => row.position < before).slice(-cap).reverse());
      expect((await store.readAttempt(id))?.answers.map(row => row.position)).toEqual(answers.map(row => row.position));
    }
  });

  it.each([
    { rules_version: "v1/levels-3-4", rules: { ...rules, version: "v1/levels-3-4", liveLevels: { lower: 3, upper: 3 } } },
    { rules_version: "v1/levels-3-3", rules: { ...rules, version: "v1/levels-3-3" } },
    { rules_version: "different" }, { rules: { ...rules, topicCheck: [] } }, { ladder_versions: [] },
    { rules: { ...rules, lowerLine: { level: 3, crossing: "skip" } } },
    { ladder_versions: [null] }, { ladder_versions: [{ ...pin, version: 0 }] }, { ladder_versions: [pin, pin] },
    { ladder_versions: [{ ...pin, contentHash: "" }] }, { flags: { answerCount: 2 } },
    { rules: { ...rules, liveLevels: { lower: 3, upper: 4 } } },
  ])("rejects a damaged placement record before reading older answers %#", async patch => {
    const page = vi.fn(() => [answer(1)]);
    await expect(fixture(patch, page).store.readAttempt(id)).rejects.toThrow(/assessment v2/);
    expect(page).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, [answer(1)], [answer(0), answer(0)], [{ ...answer(0), boxes: [3] }], [{ ...answer(0), away_ms: -1 }]]
    .map(rows => ({ rows })))("rejects damaged pages or answers %#", async ({ rows }) => {
    await expect(fixture({}, () => rows).store.readAttempt(id)).rejects.toThrow(/assessment v2/);
  });

  it("rejects a gap in the positions without asking for older answers", async () => {
    const page = vi.fn((before: number) => [answer(5), answer(0)].filter(row => row.position < before));
    await expect(fixture({}, page).store.readAttempt(id)).rejects.toThrow(/assessment v2/);
    expect(page).toHaveBeenCalledTimes(1);
  });

  it("checks the level, topic and position before replaying a stored verdict", async () => {
    const { store } = fixture({ rules: { ...rules, probeKeyTopics: 1, probeFailWrong: 1, safetyNetQuestions: 1 } });
    const saved = await store.readAttempt(id);
    if (!saved) throw new Error("Missing fixture");
    const topic = { id: "3-1", key: true, tested: true, buildsOn: [], questions: [{ id: "q", prompt: "1+1" }] };
    const read = { versions: [pin], answers: {}, ladder: [{ id: "L3", name: "3", groups: [{ id: "g", topics: [topic] }] }] };
    const row = { levelId: "L3", topicId: "3-1", questionId: "q", position: 0, right: true, boxes: ["2"], timeMs: 1, awayMs: 0, awayCount: 0, answeredAt: now };
    expect(() => replayAttempt(read, saved.attempt, [row])).not.toThrow();
    for (const mismatch of [{ levelId: "L2" }, { topicId: "3-2" }, { position: 1 }]) {
      expect(() => replayAttempt(read, saved.attempt, [{ ...row, ...mismatch }])).toThrow(/assessment v2/);
    }
  });

  it.each([{ older: null }, { older: [] }])("rejects a missing older page rather than replaying part of the answers %#", async ({ older }) => {
    const rows = Array.from({ length: ANSWER_PAGE_ROWS }, (_, i) => answer(ANSWER_PAGE_ROWS - i));
    await expect(fixture({}, before => before === Infinity ? rows : older).store.readAttempt(id)).rejects.toThrow(/assessment v2/);
  });

  it("fails reads and saves without expiring a damaged attempt or writing progress", async ({ onTestFinished }) => {
    const observe = vi.fn();
    setProductObserver(observe);
    onTestFinished(() => setProductObserver(null));
    const { store, writes } = fixture({ rules_version: "different" });
    const gate = async () => ({ open: true, parentId: null });
    const deps = () => ({ store, bankStore: memoryBankStore(), now: () => Date.parse(now) + 1000, newToken: () => "token", newSeed: () => 1 });
    const headers = { Authorization: "Bearer token" };
    const url = "https://example.invalid/api/assessment-v2/attempts/" + id;
    const request = new Request(url + "/answers", { method: "POST", headers, body: JSON.stringify({ questionId: "q0", boxes: ["1"], timeMs: 1 }) });
    const replies = [await readAttemptRoute(new Request(url, { headers }), id, gate, deps), await submitAnswerRoute(request, id, gate, deps)];
    expect(writes).toEqual([]);
    const failure = { code: "assessment.invalid_attempt", attributes: {} };
    expect(observe.mock.calls).toEqual([[failure], [failure]]);
    for (const reply of replies) {
      expect(reply.status).toBe(503);
      expect(await reply.json()).toMatchObject({ error: "store_failed" });
    }
  });
});
