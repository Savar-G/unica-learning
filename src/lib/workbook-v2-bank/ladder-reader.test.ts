// The ladder reader (UNI-314): the placement engine's ladder, read from the latest frozen snapshot of each frozen level
// in ladder order, with the snapshot versions it used pinned. Synthetic full levels are frozen with the fake renderer
// into the memory store, then read back through the Supabase adapter over a fake PostgREST that serves the same tables.
import { beforeAll, describe, expect, it } from "vitest";
import { answer, DEFAULT_PLACEMENT_RULES, next, result, start, type Ladder, type PlacementState, type ServedQuestion } from "@/lib/assessment-v2";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, TEST_ROWS, withOwnPrompts } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { readLadder, readLadderAtVersions, type LadderInput, type LadderRead, type QuestionAnswer } from "./ladder-reader";
import { memoryBankStore } from "./memory-store";
import { frozenItems, frozenSnapshot, hashOf, manifestHash, snapshotItems } from "./snapshot-items";
import { fakeBankSupabase, named } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";
import { testReport, withTestedFlags } from "./test-topics";
import type { BankLevelStatus, BankStore } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const levelOf = (draft: Rec) => String((draft.level as Rec).id);
const RUN = Date.now().toString(36);

/** A full level named `name`, with the builds-on links `links` (topic number to codes) in place of the fixture's. */
function levelDraft(tag: string, name: string, links: Record<number, string[]>, change: (draft: Rec) => void = () => {}): Rec {
  const draft = named(fullLevelDraft(`${RUN}${tag}`), name);
  recs(draft.topics).forEach((topic, i) => {
    delete topic.buildsOn;
    if (links[i + 1]) topic.buildsOn = links[i + 1];
  });
  change(draft);
  return draft;
}

async function importApproved(store: BankStore, draft: Rec): Promise<void> {
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  await approveAll(store, levelOf(draft));
}

async function freeze(store: BankStore, draft: Rec) {
  const frozen = await freezeLevel(store, levelOf(draft), { renderer: fakeRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  return frozen;
}

/** Renames a level and moves it on the ladder, as an admin edit of bank_levels would. */
async function moveLevel(store: BankStore, levelId: string, display_name: string, position: number): Promise<void> {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error(`no level ${levelId}`);
  const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, display_name, position }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

/** Sets the state of a level, as an admin edit of bank_levels would. */
async function setStatus(store: BankStore, levelId: string, status: BankLevelStatus): Promise<void> {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error(`no level ${levelId}`);
  const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, status }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

/**
 * Writes the level's first snapshot with the tested flags its own topics give, and no check against the other levels
 * (each other level is retired for the write and brought back after it): a snapshot that a freeze before those checks
 * could have written.
 */
async function writeUnchecked(store: BankStore, draft: Rec): Promise<void> {
  const levelId = levelOf(draft);
  const aside = (await store.readLevels()).filter((level) => level.id !== levelId && level.status !== "retired");
  for (const level of aside) await setStatus(store, level.id, "retired");
  try { await writeFirstSnapshot(store, levelId); } finally {
    for (const level of aside) await setStatus(store, level.id, level.status);
  }
}

async function writeFirstSnapshot(store: BankStore, levelId: string): Promise<void> {
  const rows = await store.readLevel(levelId);
  const name = `${levelId}-v1`;
  const snapshot = frozenSnapshot(rows, name);
  if (!snapshot) throw new Error("no level");
  const flagged = withTestedFlags(snapshot, testReport(snapshot));
  const items = snapshotItems(flagged);
  const written = await store.writeSnapshot({
    levelId, expected: String(rows.version), version: 1, name, frozenBy: "Test admin", minEngineVersion: "test", contentHash: hashOf(flagged), manifestHash: manifestHash(items), items,
  });
  if (!written.ok) throw new Error(written.problem);
}

function readOk(read: LadderRead): LadderInput {
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read;
}

const topicsOf = (ladder: Ladder, levelId: string) => (ladder.find((level) => level.id === levelId)?.groups ?? []).flatMap((group) => group.topics);
const topicOf = (ladder: Ladder, code: string) => ladder.flatMap((level) => level.groups.flatMap((group) => group.topics)).find((topic) => topic.id === code);
const codes = (name: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${name}-${from + i}`);

/**
 * A scripted child who knows every level in `knows` and nothing else: the boxes it writes are the answer key's for a
 * level it knows and a wrong number for any other, and each answer is marked against the answer key.
 */
function takeTest(input: LadderInput, grade: number, seed: number, knows: ReadonlySet<string>) {
  const boxesFor = (question: ServedQuestion): string[] => {
    const key: QuestionAnswer = input.answers[question.question.id];
    return knows.has(question.levelId) ? [...key.boxes] : key.boxes.map((box) => `${Number(box) + 1}`);
  };
  let state: PlacementState = start({ grade, ladder: input.ladder, rules: DEFAULT_PLACEMENT_RULES, seed });
  const asked: ServedQuestion[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length > 400) throw new Error("the test never finished");
    const written = boxesFor(step);
    const right = JSON.stringify(written) === JSON.stringify(input.answers[step.question.id].boxes);
    asked.push(step);
    state = answer(state, step, right);
  }
  return { asked, outcome: result(state) };
}

describe("readLadder on frozen synthetic levels", () => {
  // Level 2 (position 2), Level 3 (position 3, whose topic 20 shares a test row with topic 1), and a level frozen as "4"
  // (each level with test questions of its own)
  // and then renamed "Calc 1" and moved to position 13. Level 5 is imported and approved but never frozen.
  const levels = {
    two: levelDraft("two", "2", { 8: ["2-7", "1-20"] }),
    three: withOwnPrompts(levelDraft("three", "3", { 8: ["3-7", "2-20"] }, (draft) => {
      const last = recs(draft.topics)[19];
      last.test = [...recs(last.test), { ...structuredClone(TEST_ROWS[1][0]), id: "test-20-3" }];
    }), "L3"),
    calc: withOwnPrompts(levelDraft("calc", "4", { 2: ["4-1"], 8: ["4-7", "3-20"] }), "L4"),
    draft: levelDraft("draft", "5", {}),
  };
  const ids = { two: levelOf(levels.two), three: levelOf(levels.three), calc: levelOf(levels.calc), draft: levelOf(levels.draft) };
  let store: BankStore;
  let frozen: Record<"two" | "three" | "calc" | "twoAgain", Awaited<ReturnType<typeof freeze>>>;
  let first: LadderInput;
  let firstCopy: LadderInput;
  let again: LadderInput;
  let afterRefreeze: LadderInput;
  let atFirstVersions: LadderInput;

  beforeAll(async () => {
    const fake = fakeBankSupabase();
    store = supabaseBankStore(fake.db);
    for (const draft of Object.values(levels)) await importApproved(fake.memory, draft);
    frozen = { two: await freeze(fake.memory, levels.two), three: await freeze(fake.memory, levels.three), calc: await freeze(fake.memory, levels.calc) } as typeof frozen;
    await moveLevel(fake.memory, ids.calc, "Calc 1", 13);
    first = readOk(await readLadder(store));
    firstCopy = structuredClone(first);
    again = readOk(await readLadder(store));
    // Level 2 is frozen again with the rows of its last topic in the other order, after the ladder above was read.
    const reordered = structuredClone(levels.two);
    const last = recs(reordered.topics)[19];
    last.test = [...recs(last.test)].reverse();
    await importApproved(fake.memory, reordered);
    frozen.twoAgain = await freeze(fake.memory, reordered);
    afterRefreeze = readOk(await readLadder(store));
    atFirstVersions = readOk(await readLadderAtVersions(store, first.versions));
  }, 180_000);

  it("reads every frozen level in the order of its position, skips a level with no snapshot, and pins each snapshot", () => {
    expect(first.ladder.map((level) => [level.id, level.name])).toEqual([[ids.two, "2"], [ids.three, "3"], [ids.calc, "Calc 1"]]);
    expect(first.versions).toEqual([
      { levelId: ids.two, levelName: "2", position: 2, snapshotId: frozen.two.snapshotId, snapshotName: frozen.two.name, version: 1, contentHash: frozen.two.hash },
      { levelId: ids.three, levelName: "3", position: 3, snapshotId: frozen.three.snapshotId, snapshotName: frozen.three.name, version: 1, contentHash: frozen.three.hash },
      { levelId: ids.calc, levelName: "Calc 1", position: 13, snapshotId: frozen.calc.snapshotId, snapshotName: frozen.calc.name, version: 1, contentHash: frozen.calc.hash },
    ]);
    expect(JSON.parse(JSON.stringify(first.versions))).toEqual(first.versions);
    expect(first.ladder.some((level) => level.id === ids.draft)).toBe(false);
  });

  it("gives each level its 3 groups in topic order, each ending at its key topic, with the tested flag of each topic", () => {
    const three = first.ladder[1];
    expect(three.groups.map((group) => group.topics.map((topic) => topic.id))).toEqual([codes("3", 1, 7), codes("3", 8, 13), codes("3", 14, 20)]);
    expect(three.groups.map((group) => group.topics.filter((topic) => topic.key).map((topic) => topic.id))).toEqual([["3-7"], ["3-13"], ["3-20"]]);
    // Every question of topic 3-1 is shared with topic 3-20, so the freeze left 3-1 untested.
    expect(topicsOf(first.ladder, ids.three).filter((topic) => !topic.tested).map((topic) => topic.id)).toEqual(["3-1"]);
    expect(topicOf(first.ladder, "3-1")?.questions).toEqual([]);
    expect(topicsOf(first.ladder, ids.calc).map((topic) => topic.id)).toEqual(codes("4", 1, 20));
  });

  it("resolves builds-on links to topics of the ladder, across levels, and drops a link to a level that is not on it", () => {
    expect(topicOf(first.ladder, "2-8")?.buildsOn).toEqual(["2-7"]);
    expect(topicOf(first.ladder, "3-8")?.buildsOn).toEqual(["3-7", "2-20"]);
    expect(topicOf(first.ladder, "4-2")?.buildsOn).toEqual(["4-1"]);
    expect(topicOf(first.ladder, "4-8")?.buildsOn).toEqual(["4-7", "3-20"]);
    expect(topicOf(first.ladder, "4-9")?.buildsOn).toEqual([]);
  });

  it("gives the engine only the id and prompt of each question of a tested topic, and the answers in a separate key", () => {
    const questions = first.ladder.flatMap((level) => level.groups.flatMap((group) => group.topics.flatMap((topic) => topic.questions.map((q) => ({ topic, q })))));
    expect(questions.every(({ q }) => Object.keys(q).sort().join() === "id,prompt")).toBe(true);
    expect(Object.keys(first.answers).sort()).toEqual(questions.map(({ q }) => q.id).sort());
    // Topic 3 of Level 2 has the row fact.add of the table 2: "2+5=□" asks for 7, in one box.
    const twoPlusFive = topicOf(first.ladder, "2-3")?.questions.find((q) => q.prompt === "2+5=□");
    expect(twoPlusFive && first.answers[twoPlusFive.id]).toEqual({ levelId: ids.two, topicId: "2-3", form: "number", boxes: ["7"], lowestTerms: false });
    for (const { topic, q } of questions) expect(first.answers[q.id]).toMatchObject({ topicId: topic.id });
  });

  it("leaves out of a topic every question that another topic of the level also gives, as the freeze counts them", () => {
    const fromRow = (code: string, row: string) => (topicOf(first.ladder, code)?.questions ?? []).filter((q) => q.id.startsWith(`${code}/${row}-`));
    expect(fromRow("3-20", "test-20-3")).toEqual([]);
    expect(fromRow("3-20", "test-20-1").length).toBeGreaterThan(0);
    expect(fromRow("3-20", "test-20-2").length).toBeGreaterThan(0);
    expect(topicOf(first.ladder, "3-20")?.questions.length).toBe(topicOf(first.ladder, "2-20")?.questions.length);
  });

  it("reads the same snapshots the same way, so one seed serves the same questions in the same order", () => {
    expect(again).toStrictEqual(first);
    const knows = new Set([ids.two, ids.three]);
    const once = takeTest(first, 4, 11, knows);
    const twice = takeTest(again, 4, 11, knows);
    expect(twice.asked).toEqual(once.asked);
    expect(takeTest(first, 4, 12, knows).asked.map((q) => q.question.id)).not.toEqual(once.asked.map((q) => q.question.id));
  });

  it("places a scripted child through a whole test on the frozen ladder", () => {
    const partway = takeTest(first, 4, 11, new Set([ids.two, ids.three]));
    expect(partway.asked.length).toBeGreaterThan(0);
    expect(partway.outcome).toMatchObject({ status: "placed", start: { levelId: ids.calc, topicId: "4-1" } });
    expect(partway.outcome.levels.find((level) => level.levelId === ids.calc)).toMatchObject({ passed: false });
    const everything = takeTest(first, 2, 11, new Set([ids.two, ids.three, ids.calc]));
    expect(everything.outcome).toMatchObject({ status: "clear", start: null });
    const nothing = takeTest(first, 4, 11, new Set());
    expect(nothing.outcome).toMatchObject({ status: "placed", start: { levelId: ids.two, topicId: "2-1" } });
  });

  it("serves every scripted child a whole test without running out of questions", () => {
    const all = [ids.two, ids.three, ids.calc];
    for (let seed = 1; seed <= 6; seed++) {
      for (const grade of [0, 2, 4, 9]) {
        for (let known = 0; known <= all.length; known++) expect(() => takeTest(first, grade, seed, new Set(all.slice(0, known)))).not.toThrow();
      }
    }
  });

  it("does not change a ladder already read when a level is frozen again, and reads it again from its pinned versions", () => {
    expect(first).toStrictEqual(firstCopy);
    expect(afterRefreeze.versions[0]).toEqual({ ...first.versions[0], snapshotId: frozen.twoAgain.snapshotId, snapshotName: frozen.twoAgain.name, version: 2, contentHash: frozen.twoAgain.hash });
    expect(topicOf(afterRefreeze.ladder, "2-20")?.questions[0].id).toBe("2-20/test-20-2-1");
    expect(topicOf(first.ladder, "2-20")?.questions[0].id).toBe("2-20/test-20-1-1");
    expect(atFirstVersions).toStrictEqual(first);
  });

  it("refuses a pin whose version or level is not the snapshot it names", async () => {
    const [pin] = first.versions;
    const wrong = `Level 2: the snapshot "${pin.snapshotId}" is not the pinned version of level ${ids.two}.`;
    expect(await readLadderAtVersions(store, [{ ...pin, version: 2 }])).toEqual({ ok: false, problems: [wrong] });
    expect(await readLadderAtVersions(store, [{ ...pin, levelId: ids.three }])).toEqual({ ok: false, problems: [`Level 2: the snapshot "${pin.snapshotId}" is not the pinned version of level ${ids.three}.`] });
  });
});

describe("readLadder refusals", () => {
  it("refuses a bank with no frozen level", async () => {
    const store = memoryBankStore();
    const draft = fullLevelDraft(`${RUN}none`);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    expect(await readLadder(store)).toEqual({ ok: false, problems: [`No level is frozen yet, so there is no ladder to place a child on (levels not frozen: ${levelOf(draft)}).`] });
  });

  it("refuses a snapshot written without tested flags, and leaves out a retired level", async () => {
    const store = memoryBankStore();
    const draft = levelDraft("flagless", "6", {});
    await importApproved(store, draft);
    const rows = await store.readLevel(levelOf(draft));
    const name = `${levelOf(draft)}-v1`;
    const snapshot = frozenSnapshot(rows, name);
    const items = frozenItems(rows, name);
    if (!snapshot || !items) throw new Error("no level");
    // A write of the working copy as it is: the write takes it, since it holds no tested flags to check.
    const written = await store.writeSnapshot({
      levelId: levelOf(draft), expected: String(rows.version), version: 1, name, frozenBy: "Test admin", minEngineVersion: "test",
      contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items,
    });
    expect(written).toMatchObject({ ok: true });
    const read = await readLadder(store);
    expect(read.ok).toBe(false);
    expect(read.ok ? [] : read.problems).toContain(`Level 6 (snapshot ${name}), topic 6-1 does not say whether it is tested: freeze the level again.`);
    const level = (await store.readLevel(levelOf(draft))).level;
    if (!level) throw new Error("no level");
    await store.writeLevel({ expected: (await store.readLevel(levelOf(draft))).version, level: { ...level, status: "retired" }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
    expect(await readLadder(store)).toEqual({ ok: false, problems: ["No level is frozen yet, so there is no ladder to place a child on."] });
  });

  it("refuses two levels whose tested topics share their test questions, instead of running out of questions mid-test", async () => {
    const store = memoryBankStore();
    const [two, three] = [levelDraft("share2", "2", {}), levelDraft("share3", "3", {})];
    for (const draft of [two, three]) await importApproved(store, draft);
    await freeze(store, two);
    await writeUnchecked(store, three);
    const read = await readLadder(store);
    expect(read.ok ? [] : read.problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Level 2 \(snapshot .+\), topic 2-7 is tested and has 0 test questions that no other topic of the ladder gives, and it needs at least 15\.$/),
      expect.stringMatching(/^Level 3 \(snapshot .+\), topic 3-1 is tested and has 0 test questions that no other topic of the ladder gives, and it needs at least 8\.$/),
    ]));
    expect(read.ok ? [] : read.problems).toHaveLength(40);
  }, 120_000);

  it("refuses a builds-on link to an untested topic of the ladder, or to a topic a level of the ladder does not have", async () => {
    const store = memoryBankStore();
    const two = levelDraft("link2", "2", {}, (draft) => { delete recs(draft.topics)[9].test; });
    const three = withOwnPrompts(levelDraft("link3", "3", { 5: ["2-10"], 6: ["2-25"], 8: ["2-9", "1-20"] }), "L3");
    for (const draft of [two, three]) await importApproved(store, draft);
    await freeze(store, two);
    await writeUnchecked(store, three);
    expect(await readLadder(store)).toEqual({ ok: false, problems: [
      "Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics.",
      "Topic 3-6 builds on 2-25, which no level of the ladder has.",
    ] });
  }, 120_000);

  it("refuses a pinned version that is not the snapshot it names", async () => {
    const store = memoryBankStore();
    expect(await readLadderAtVersions(store, [])).toEqual({ ok: false, problems: ["The pinned ladder has no levels."] });
    const pin = { levelId: "synth-test-x", levelName: "2", position: 2, snapshotId: "no-such-snapshot", snapshotName: "x-v1", version: 1, contentHash: "0".repeat(64) };
    expect(await readLadderAtVersions(store, [pin])).toEqual({ ok: false, problems: ['Level 2: There is no snapshot "no-such-snapshot".'] });
  });
});
