import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SignoffRow } from "@/lib/admin-curriculum";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { reviewItem } from "@/lib/workbook-v2-bank/reviews";
import * as sheetInputs from "@/lib/workbook-v2-bank/sheet-inputs";
import type { LevelRows, ReviewDecision, ReviewRow } from "@/lib/workbook-v2-bank/types";
import { pageFile, planReview } from "@/lib/workbook-v2-review/render-plan";
import { addToday, reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "@/lib/workbook-v2-review/review.fixtures";
import { bankTopicPath, climbOf, type LadderLine, ladderDifferences, sheetBucket, topicPage, topicSignoff } from "./admin-bank";
import { ladderLines } from "./admin-curriculum-levels";
import { bankLevelsView, bankTopicLoad, type AdminBankDeps } from "./admin-bank-load";


const TOPIC = "synth-review-topic-1";
const ORDER = [SYNTH_SHEETS.columns, SYNTH_SHEETS.bars, SYNTH_SHEETS.stories];

const LADDER: LadderLine[] = ORDER.flatMap((_, i) => (["a", "b"] as const).map((side) => ({
  topic: 1, code: "99-1", sheet: i + 1, side, unicaPage: 2 * i + (side === "a" ? 1 : 2), role: i === 2 ? "word" as const : "practice" as const,
  kind: side === "a" ? "observed" as const : "own" as const, step: `Invented step ${i + 1}${side}.`, cites: side === "a" ? [`${i + 1}a`] : [],
})));

const signoff = (founder: SignoffRow["founder"], approved = true, at = "2026-12-05T18:17:37.000Z"): SignoffRow =>
  ({ level: "99", scope: "topic", topic_number: 1, founder, approved, updated_at: at, updated_by_email: `${founder}@example.invalid` });

let world: ReviewWorld;
let signoffs: SignoffRow[];
let ladder: LadderLine[] | null;
beforeEach(async () => {
  world = await reviewWorld();
  signoffs = [];
  ladder = LADDER;
});
const deps = (): AdminBankDeps => ({
  bank: world.bank, comments: world.comments, cache: world.cache,
  signoffs: async (level) => signoffs.filter((s) => s.level === level),
  ladder: (level) => (level === "99" ? ladder : null),
});
const decide = (sheetId: string, decision: ReviewDecision) =>
  reviewItem(world.bank, { level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: sheetId, revision: 1, reviewer: "Savar", decision, comment: null });

async function rowsWithRefs(change: (ref: string, sheet: number, side: "front" | "back") => string | null = (ref) => ref): Promise<LevelRows> {
  const rows = structuredClone(await world.bank.readLevel(SYNTH_LEVEL));
  for (const sheet of rows.sheets) {
    const n = ORDER.indexOf(sheet.sheet_id as (typeof ORDER)[number]) + 1;
    for (const side of ["front", "back"] as const) {
      const ref = change(`99-1 ${n}${side === "front" ? "a" : "b"}`, n, side);
      sheet.basis[side] = { ...(sheet.basis[side] ?? {}), ...(ref === null ? {} : { ladder: ref }), plan: `Plan of ${n}${side}.` };
    }
  }
  return rows;
}

describe("sheetBucket", () => {
  it("counts an approval as approved, any other decision or an open comment as in review, else drafted", () => {
    expect(sheetBucket("approved", 2)).toBe("approved");
    expect(sheetBucket("changes_requested", 0)).toBe("in-review");
    expect(sheetBucket("rejected", 0)).toBe("in-review");
    expect(sheetBucket("stale", 0)).toBe("in-review");
    expect(sheetBucket("not-reviewed", 1)).toBe("in-review");
    expect(sheetBucket("not-reviewed", 0)).toBe("drafted");
  });
});

describe("the levels list", () => {
  it("counts sheets by level and topic without hashing when no approval has a stored hash", async ({ onTestFinished }) => {
    await decide(SYNTH_SHEETS.columns, "approved");
    await decide(SYNTH_SHEETS.bars, "changes_requested");
    const inputsOf = vi.fn(sheetInputs.sheetInputsOf(await world.bank.readLevel(SYNTH_LEVEL)));
    const spy = vi.spyOn(sheetInputs, "sheetInputsOf").mockReturnValue(inputsOf);
    onTestFinished(() => spy.mockRestore());
    const view = await bankLevelsView(deps(), undefined);
    if (view === "unknown-level") throw new Error("unexpected");
    expect(view.levels).toEqual([{ id: SYNTH_LEVEL, name: "Level 99", status: "draft", version: null, topics: 1, sheets: { drafted: 1, inReview: 1, approved: 1, total: 3 } }]);
    expect(view.picked?.id).toBe(SYNTH_LEVEL);
    expect(view.topics[0].sheets).toEqual(view.levels[0].sheets);
    expect(inputsOf).not.toHaveBeenCalled();
  });

  it("counts a sheet with an open comment as in review", async () => {
    await world.comments.addComment({ level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.stories, revision: 1, seed: null, side: null, author: "Cedric", body: "Check the units." });
    const view = await bankLevelsView(deps(), SYNTH_LEVEL);
    if (view === "unknown-level") throw new Error("unexpected");
    expect(view.levels[0].sheets).toEqual({ drafted: 2, inReview: 1, approved: 0, total: 3 });
  });

  it("lists the picked level's topics with their counts and ladder sign-off, and refuses an unknown level", async () => {
    signoffs = [signoff("savar")];
    const view = await bankLevelsView(deps(), SYNTH_LEVEL);
    if (view === "unknown-level") throw new Error("unexpected");
    expect(view.topics.map((t) => [t.id, t.code, t.sheets.total, t.signoff.status])).toEqual([[TOPIC, "99-1", 3, "partial"]]);
    expect(await bankLevelsView(deps(), "no-such-level")).toBe("unknown-level");
  });
});

describe("the ladder sign-off", () => {
  it("shows who approved and when, from the Curriculum page's rows", () => {
    const shown = topicSignoff("99-1", [], [signoff("savar"), signoff("cedric", false, "2026-12-01T05:52:29.000Z")], LADDER);
    expect(shown.founders).toEqual([
      { founder: "savar", name: "Savar", approved: true, at: "2026-12-05T18:17:37.000Z", by: "savar@example.invalid" },
      { founder: "cedric", name: "Cedric", approved: false, at: "2026-12-01T05:52:29.000Z", by: "cedric@example.invalid" },
    ]);
    expect(shown.status).toBe("partial");
    expect(shown.curriculumTopic).toBe(1);
  });

  it("is signed when both approved and every side names its ladder line in order", async () => {
    const rows = await rowsWithRefs();
    const topicSheets = ORDER.map((id) => rows.sheets.find((s) => s.sheet_id === id)!);
    expect(ladderDifferences("99-1", topicSheets, LADDER)).toEqual([]);
    expect(topicSignoff("99-1", topicSheets, [signoff("savar"), signoff("cedric")], LADDER).status).toBe("signed");
  });

  it("needs a new look when a side's basis no longer names its approved line", async () => {
    const rows = await rowsWithRefs((ref, sheet, side) => (sheet === 2 && side === "back" ? "99-1 3b" : sheet === 3 && side === "front" ? null : ref));
    const topicSheets = ORDER.map((id) => rows.sheets.find((s) => s.sheet_id === id)!);
    const shown = topicSignoff("99-1", topicSheets, [signoff("savar"), signoff("cedric")], LADDER);
    expect(shown.status).toBe("needs-look");
    expect(shown.differences).toEqual([
      "Sheet 2, back: its basis names 99-1 3b, and the signed line here is 99-1 2b.",
      "Sheet 3, front: its basis names no line of the ladder (the signed line is 99-1 3a).",
    ]);
  });

  it("says so when the topic has more or fewer sheets than the approved ladder", async () => {
    const rows = await rowsWithRefs();
    const two = ORDER.slice(0, 2).map((id) => rows.sheets.find((s) => s.sheet_id === id)!);
    expect(ladderDifferences("99-1", two, LADDER)).toEqual(["The signed ladder has 3 sheets and the topic has 2."]);
    expect(ladderDifferences("99-1", ORDER.map((id) => rows.sheets.find((s) => s.sheet_id === id)!), LADDER.slice(0, 4))).toEqual([
      "Sheet 3, front: the signed ladder has no line 99-1 3a.", "Sheet 3, back: the signed ladder has no line 99-1 3b.",
    ]);
  });
});

describe("the climb", () => {
  it("reads only the bank check's rule that a row is easier than the row above it", () => {
    expect(climbOf([
      'Sheet "s1", front side, row "r2": this row is easier than the row above it.',
      'Sheet "s1", back side: 12 questions do not fit the template "t", which has 8 places.',
    ])).toEqual({ drops: [{ sheetId: "s1", side: "front", rowId: "r2" }], other: ['Sheet "s1", back side: 12 questions do not fit the template "t", which has 8 places.'] });
  });

  it("climbs on every side of the synthetic topic, and marks the side whose rows go down", async () => {
    const before = await bankTopicLoad(deps(), SYNTH_LEVEL, TOPIC);
    if (before === "not-found") throw new Error("unexpected");
    expect(before.view.climb).toEqual({ checked: 6, climbing: 6, sides: 6, other: [] });
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => {
      const front = c.front as { rows: unknown[] };
      front.rows = [front.rows[1], front.rows[0]];
    });
    const after = await bankTopicLoad(deps(), SYNTH_LEVEL, TOPIC);
    if (after === "not-found") throw new Error("unexpected");
    expect(after.view.climb).toEqual({ checked: 6, climbing: 5, sides: 6, other: [] });
    expect(after.view.sheets[0].sides.map((s) => [s.side, s.drops])).toEqual([["front", ["no-carry"]], ["back", []]]);
  });
  it("marks a side unchecked when the check dropped it, and keeps the other sides' results", async () => {
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => {
      const front = c.front as { rows: unknown[] };
      front.rows = [front.rows[1], front.rows[0]];
    });
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.bars, (c) => {
      delete (c.back as { instruction?: unknown }).instruction;
    });
    const loaded = await bankTopicLoad(deps(), SYNTH_LEVEL, TOPIC);
    if (loaded === "not-found") throw new Error("unexpected");
    expect(loaded.view.sheets.map((sheet) => sheet.sides.map((s) => [s.checked, s.drops]))).toEqual([
      [[true, ["no-carry"]], [true, []]], [[true, []], [false, []]], [[true, []], [true, []]],
    ]);
    expect(loaded.view.climb).toMatchObject({ checked: 5, climbing: 4, sides: 6 });
    expect(loaded.view.climb.other.length).toBeGreaterThan(0);
  });

  it("marks a side unchecked when the check dropped one of its rows", async () => {
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => {
      const back = c.back as { rows: { shape: string }[] };
      back.rows[0].shape = "no-such-shape";
    });
    const loaded = await bankTopicLoad(deps(), SYNTH_LEVEL, TOPIC);
    if (loaded === "not-found") throw new Error("unexpected");
    expect(loaded.view.sheets.flatMap((sheet) => sheet.sides.map((s) => s.checked))).toEqual([true, false, true, true, true, true]);
    expect(loaded.view.climb).toMatchObject({ checked: 5, climbing: 5, sides: 6 });
    expect(loaded.view.climb.other.some((p) => p.includes("no-such-shape"))).toBe(true);
  });
});

describe("the topic page", () => {
  it("checks only page approvals in the selected topic and flags the changed story", async ({ onTestFinished }) => {
    const rows = await world.bank.readLevel(SYNTH_LEVEL);
    rows.topics.push({ ...rows.topics[0], id: "other", code: "99-2", position: 1 });
    rows.sheets.push({ ...rows.sheets[0], topic_id: "other", sheet_id: "other-sheet" });
    const before = sheetInputs.sheetInputsOf(rows);
    const reviews = rows.sheets.map((sheet, id): ReviewRow => ({
      id, level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: sheet.sheet_id, revision: sheet.revision,
      decision: sheet.sheet_id === SYNTH_SHEETS.bars ? "rejected" : "approved", inputs_hash: before(sheet.sheet_id),
      reviewer: "Savar", comment: null, created_at: "2026-12-01T00:00:00Z",
    }));
    rows.questions.forEach(addToday);
    const inputsOf = vi.fn(sheetInputs.sheetInputsOf(rows));
    const spy = vi.spyOn(sheetInputs, "sheetInputsOf").mockReturnValue(inputsOf);
    onTestFinished(() => spy.mockRestore());
    const view = topicPage({ rows, topicId: TOPIC, reviews, openComments: new Map(), signoffs: [], ladder: null, problems: [] })!;
    expect(view.sheets.map((s) => s.state)).toEqual(["approved", "rejected", "stale"]);
    expect(view.counts).toEqual({ approved: 1, inReview: 2, drafted: 0, total: 3 });
    expect(inputsOf.mock.calls).toEqual([[SYNTH_SHEETS.columns], [SYNTH_SHEETS.stories]]);
  });

  it("shows the sheets in order with each side's ladder line, pages, state and the standards tags", async () => {
    await decide(SYNTH_SHEETS.bars, "approved");
    signoffs = [signoff("savar"), signoff("cedric")];
    const rows = await rowsWithRefs();
    rows.topics[0].standards_tags = ["BC: Mathematics 4", "CCSS 4.NBT.B.5"];
    const view = topicPage({ rows, topicId: TOPIC, reviews: await world.bank.readReviews(SYNTH_LEVEL), openComments: new Map(), signoffs, ladder: LADDER, problems: [] })!;
    expect(view.topic).toEqual({ id: TOPIC, code: "99-1", number: 1, title: "Invented review topic", childTitle: null, standardsTags: ["BC: Mathematics 4", "CCSS 4.NBT.B.5"] });
    expect(view.sheets.map((s) => [s.sheetId, s.number, s.firstPage, s.state, s.bucket])).toEqual([
      [SYNTH_SHEETS.columns, 1, 1, "not-reviewed", "drafted"], [SYNTH_SHEETS.bars, 2, 3, "approved", "approved"], [SYNTH_SHEETS.stories, 3, 5, "not-reviewed", "drafted"],
    ]);
    expect(view.sheets[0].sides[0]).toEqual({
      side: "front", page: 1, ref: "99-1 1a", step: "Invented step 1a.", kind: "observed", role: "practice", cites: ["1a"], plan: "Plan of 1front.", deviation: null, checked: true, drops: [],
    });
    expect(view.signoff.status).toBe("signed");
    expect(view.approveHref).toBe("/admin/curriculum?topic=1");
    expect(view.counts).toEqual({ drafted: 2, inReview: 0, approved: 1, total: 3 });
  });

  it("falls back to the basis's own step, kind and cites when the level has no prepared ladder", async () => {
    const rows = await rowsWithRefs();
    rows.sheets.find((s) => s.sheet_id === SYNTH_SHEETS.columns)!.basis.front = { step: "Own step.", kind: "interpolated", source_ref: ["kumon:C:6a"], deviation: "One box for the whole answer." };
    const view = topicPage({ rows, topicId: TOPIC, reviews: [], openComments: new Map(), signoffs: [], ladder: null, problems: [] })!;
    expect(view.sheets[0].sides[0]).toMatchObject({ ref: null, step: "Own step.", kind: "interpolated", role: null, cites: ["kumon:C:6a"], deviation: "One box for the whole answer." });
    expect(view.approveHref).toBeNull();
    expect(view.signoff).toMatchObject({ status: "unmatched", curriculumTopic: null, compared: false, differences: [] });
  });

  it("shows the line the basis names, not the line at the sheet's place", async () => {
    const rows = await rowsWithRefs((ref, sheet, side) => (sheet === 1 && side === "front" ? "99-1 2a" : ref));
    const view = topicPage({ rows, topicId: TOPIC, reviews: [], openComments: new Map(), signoffs: [], ladder: LADDER, problems: [] })!;
    expect(view.sheets[0].sides[0]).toMatchObject({ ref: "99-1 2a", step: "Invented step 2a.", cites: ["2a"] });
  });

  it("keeps each topic's Curriculum approvals when an earlier topic is retired", async () => {
    const rows = await rowsWithRefs((ref) => ref.replace("99-1 ", "99-2 "));
    const first = rows.topics[0];
    rows.topics = [{ ...first, status: "retired" }, { ...first, id: "synth-review-topic-2", code: "99-2", position: first.position + 1, status: "draft" }];
    for (const sheet of rows.sheets) sheet.topic_id = "synth-review-topic-2";
    const ladder2 = [...LADDER, ...LADDER.map((l) => ({ ...l, topic: 2, code: "99-2", step: l.step.replace("Invented", "Second") }))];
    const approved = [signoff("savar"), signoff("cedric")];
    const view = topicPage({ rows, topicId: "synth-review-topic-2", reviews: [], openComments: new Map(), signoffs: approved, ladder: ladder2, problems: [] })!;
    expect(view.topic).toMatchObject({ code: "99-1", number: 1 });
    expect(view.signoff).toMatchObject({ status: "none", curriculumTopic: 2, differences: [], compared: true });
    expect(view.signoff.founders.map((f) => f.approved)).toEqual([false, false]);
    expect(view.approveHref).toBe("/admin/curriculum?topic=2");
    expect(view.sheets[0].sides[0]).toMatchObject({ ref: "99-2 1a", step: "Second step 1a." });
  });

  it("shows the sign-off as unmatched when the topic's code names no topic of the prepared ladder", async () => {
    const rows = await rowsWithRefs();
    rows.topics[0].code = "99-7";
    const view = topicPage({ rows, topicId: TOPIC, reviews: [], openComments: new Map(), signoffs: [signoff("savar"), signoff("cedric")], ladder: LADDER, problems: [] })!;
    expect(view.signoff).toMatchObject({ status: "unmatched", curriculumTopic: null, differences: [] });
    expect(view.signoff.founders.map((f) => f.approved)).toEqual([false, false]);
    expect(view.approveHref).toBeNull();
  });

  it("shows a line the basis names in another topic of the ladder", async () => {
    const rows = await rowsWithRefs((ref, sheet, side) => (sheet === 1 && side === "front" ? "99-2 3a" : ref));
    const ladder2 = [...LADDER, ...LADDER.map((l) => ({ ...l, topic: 2, code: "99-2", step: l.step.replace("Invented", "Second") }))];
    const view = topicPage({ rows, topicId: TOPIC, reviews: [], openComments: new Map(), signoffs: [], ladder: ladder2, problems: [] })!;
    expect(view.sheets[0].sides[0]).toMatchObject({ ref: "99-2 3a", step: "Second step 3a.", cites: ["3a"] });
  });

  it("never shows a climb that the check did not read as climbing", async () => {
    const rows = await rowsWithRefs();
    const view = topicPage({ rows, topicId: TOPIC, reviews: [], openComments: new Map(), signoffs: [], ladder: LADDER, problems: ["The region pack is wrong."], climbRead: () => false })!;
    expect(view.climb).toEqual({ checked: 0, climbing: 0, sides: 6, other: ["The region pack is wrong."] });
  });

  it("is not found for an unknown level or topic", async () => {
    expect(await bankTopicLoad(deps(), "no-such-level", TOPIC)).toBe("not-found");
    expect(await bankTopicLoad(deps(), SYNTH_LEVEL, "no-such-topic")).toBe("not-found");
  });

  it("shows a thumbnail only when the sheet review has drawn the sheet, and draws nothing itself", async () => {
    const rows = await world.bank.readLevel(SYNTH_LEVEL);
    const key = planReview(rows, SYNTH_SHEETS.bars)!.renderKey!;
    await world.cache.put(key, pageFile(1, "front"), new Uint8Array([137, 80, 78, 71]));
    const loaded = await bankTopicLoad(deps(), SYNTH_LEVEL, TOPIC);
    if (loaded === "not-found") throw new Error("unexpected");
    expect(loaded.thumbnails[SYNTH_SHEETS.bars]).toMatch(/^data:image\/png;base64,/);
    expect(loaded.thumbnails[SYNTH_SHEETS.columns]).toBeNull();
    expect(world.opened).toBe(0);
  });

  it("links each topic by level and topic id", () => {
    expect(bankTopicPath("level-3", "topic-1")).toBe("/admin/bank/levels/level-3/topics/topic-1");
  });
});

describe("the prepared ladder", () => {
  it("gives Level 3's lines with their cited sheets as codes, and nothing for a level with no prepared files", () => {
    const lines = ladderLines("3")!;
    expect(lines).toHaveLength(400);
    expect(lines[0]).toMatchObject({ topic: 1, sheet: 1, side: "a", kind: "observed", cites: ["1a"] });
    expect(lines.every((l) => l.cites.every((c) => /^[0-9]{1,4}[ab]$/.test(c)))).toBe(true);
    expect(ladderLines("99")).toBeNull();
  });
});
