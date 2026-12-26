import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { createSession, givenQuestions, storedTest } from "@/lib/assessment";
import { childProfileFacts } from "@/lib/child-profile";
import { readChildProfileAiFacts, type QuestionReader } from "@/lib/child-profile-ai";
import { childProfileQuestionReader } from "@/lib/child-profile-questions";
import type { Database } from "@/lib/database";
import type { LearningEvent } from "@/lib/learning-events";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { QUESTION_PACKAGE_VERSION, type AssessmentQuestionRef, type QuestionRef, type WorkbookQuestionRef } from "@/lib/question-package";
import { lookupStoredQuestion } from "@/lib/question-package-assessment";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const book = id(1);
const test = storedTest(createSession({ grade: 2, province: "BC" }, 42));
const assessment = (questionId: string, assessmentId = id(2)): AssessmentQuestionRef => ({ source: "assessment", assessmentId, questionId });
const workbook = (page: number, question: number, workbookId = book): WorkbookQuestionRef => ({ source: "workbook", workbookId, page, question });
const pageRow = (page_number: number) => ({ id: id(100 + page_number), page_number });
const questionRow = (ref: WorkbookQuestionRef) => ({
  page_id: pageRow(ref.page).id, question_number: ref.question, schema_version: QUESTION_PACKAGE_VERSION,
  package: { ...SAMPLE_PACKAGES["add-27-39"], ref },
});

function fixture(rows: (table: string, params: URLSearchParams) => unknown[] | Error, cap = 1000) {
  const urls: URL[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      urls.push(url);
      const result = rows(url.pathname.slice("/rest/v1/".length), url.searchParams);
      if (result instanceof Error) return Response.json({ message: result.message }, { status: 400 });
      const offset = Number(url.searchParams.get("offset"));
      const counted = new Headers(init?.headers).get("prefer")?.includes("count=exact");
      return Response.json(result.slice(offset, offset + cap), { headers: counted ? { "Content-Range": `*/${result.length}` } : {} });
    } },
  });
  return { read: childProfileQuestionReader(db), urls };
}

async function facts(read: QuestionReader, refs: QuestionRef[]) {
  const events = refs.map((question, i): LearningEvent => ({
    id: id(i), key: String(i), childId: id(3), parentId: id(4), question,
    source: question.source === "workbook" ? "marking" : "assessment",
    skill: { standard: "2.4", skills: [] }, result: "right", hints: 0, timeMs: 100,
    occurredAt: "2026-01-01T00:00:00.000Z", stuckStep: null, mistake: null, evidence: null,
  }));
  const profile = childProfileFacts({ grade: 2, assessment: null, learning: null, events });
  if (!profile) throw new Error("expected events");
  return (await readChildProfileAiFacts(read, profile, events)).events;
}

it("reads a routed test once per build and asks again for missing tests", async () => {
  const refs = givenQuestions(test, "up", null).map((q) => assessment(q.id));
  const { read, urls } = fixture((_, params) => params.get("id") === `eq.${id(2)}` ? [{ test, route: "up", stage3_route: null }] : []);
  const expected = refs.flatMap((ref) => {
    const lookup = lookupStoredQuestion(ref, { test, route: "up" });
    return lookup.status === "found" ? [lookup.package] : [];
  });
  expect(expected.length).toBeGreaterThan(0);
  const batch = [...refs, assessment("absent"), assessment("q1", id(5)), assessment("q2", id(5)), assessment("q", "bad")];
  expect(await read(batch)).toEqual(expected);
  expect(await read(batch)).toEqual(expected);
  expect(urls.map((u) => u.searchParams.get("id"))).toEqual([2, 5, 2, 5].map((n) => `eq.${id(n)}`));
});

it("reads only the newest 200 events in two requests and preserves their order", async () => {
  const refs = Array.from({ length: 200 }, (_, i) => workbook(1 + Math.floor(i / 10), 1 + i % 10));
  const { read, urls } = fixture((table) => table === "workbook_pages"
    ? Array.from({ length: 20 }, (_, i) => pageRow(i + 1)) : refs.map(questionRow).reverse());
  const result = await facts(read, [assessment("too old"), ...refs]);
  expect(urls).toHaveLength(2);
  expect(urls.every((u) => u.searchParams.get("workbook_id") === `eq.${book}`)).toBe(true);
  expect(result.map((e) => e.id)).toEqual(refs.map((_, i) => id(i + 1)));
  expect(result.every((e) => e.question?.answer === "66")).toBe(true);
});

it("keeps matching coordinates in different workbooks separate and sees replacements on the next build", async () => {
  const a = workbook(1, 1), b = workbook(1, 1, id(9));
  let replaced = false;
  const { read } = fixture((table, params) => {
    const first = params.get("workbook_id") === `eq.${book}`;
    const pageId = first ? id(10) : id(11);
    if (table === "workbook_pages") return [{ id: pageId, page_number: 1 }];
    const ref = first ? a : b;
    const sample = first && !replaced ? "add-27-39" : "subtract-83-46";
    return [{ ...questionRow(ref), page_id: pageId, package: { ...SAMPLE_PACKAGES[sample], ref } }];
  });
  const answers = async () => (await facts(read, [a, b, a])).map((e) => e.question?.answer);
  expect(await answers()).toEqual(["66", "37", "66"]);
  replaced = true;
  expect(await answers()).toEqual(["37", "37", "37"]);
});

it("keeps sparse page filters exact, follows capped responses and leaves unavailable questions unknown", async () => {
  const first = workbook(1, 2), second = workbook(2, 3), third = workbook(2, 4);
  const { read, urls } = fixture((table, params) => {
    if (params.get("workbook_id") !== `eq.${book}`) return [];
    if (table === "workbook_pages") return [pageRow(2), pageRow(1)];
    return [{ ...questionRow(second), schema_version: 999 }, questionRow(first), { ...questionRow(third), package: questionRow(first).package }];
  }, 1);
  const result = await facts(read, [second, first, third, first, workbook(1, 7), workbook(3, 1), workbook(1, 2, id(9)),
    workbook(1, 1.5), workbook(1.2, 1), workbook(1, 2, "bad")]);
  expect(result.map((e) => e.question?.answer ?? null)).toEqual([null, "66", null, "66", null, null, null, null, null, null]);
  const questions = urls.filter((u) => u.pathname.endsWith("workbook_questions"));
  expect(questions.map((u) => u.searchParams.get("offset"))).toEqual(["0", "1", "2"]);
  expect(questions[0].searchParams.get("or")).toBe(`(and(page_id.eq.${id(102)},question_number.in.(3,4)),and(page_id.eq.${id(101)},question_number.in.(2,7)))`);
  expect(urls).toHaveLength(6);
});

it("bounds the URLs for a question on each of 200 pages", async () => {
  const { read, urls } = fixture((table, params) => {
    if (table !== "workbook_pages") return [];
    return params.get("page_number")?.slice(4, -1).split(",").map((n) => pageRow(Number(n))) ?? [];
  });
  await read(Array.from({ length: 200 }, (_, i) => workbook(1000 + i, 9999 - i)));
  expect(urls.every((u) => u.href.length < 4096)).toBe(true);
  expect(urls.flatMap((u) => u.searchParams.get("or")?.match(/page_id.eq/g) ?? [])).toHaveLength(200);
});

it.each(["assessments", "workbook_pages", "workbook_questions"])("rejects a failed %s read and retries on the next build", async (failed) => {
  const ref = workbook(1, 1);
  let fail = true;
  const { read } = fixture((table) => {
    if (fail && table === failed) return new Error("offline");
    if (table === "assessments") return [];
    return table === "workbook_pages" ? [pageRow(1)] : [questionRow(ref)];
  });
  const refs = [assessment("q"), ref];
  await expect(read(refs)).rejects.toThrow("question load: offline");
  fail = false;
  expect(await read(refs)).toEqual([questionRow(ref).package]);
});

it.each(["workbook_pages", "workbook_questions"])("rejects duplicate %s rows even across page boundaries", async (duplicate) => {
  const ref = workbook(1, 1);
  const { read } = fixture((table) => {
    const row = table === "workbook_pages" ? pageRow(1) : questionRow(ref);
    return table === duplicate ? [row, row] : [row];
  }, 1);
  await expect(read([ref])).rejects.toThrow("workbook question load: JSON object requested, multiple (or no) rows returned");
});
