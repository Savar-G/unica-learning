import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Ladder } from "@/lib/assessment-v2";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { SENTINEL, testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { readLadder } from "@/lib/workbook-v2-bank/ladder-reader";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { exportRealLadder } from "./export-ladder";
import { REAL_LADDER } from "./ladder";
import {
  PRIVATE_FIELDS, extractLadderStructure, parseRealLadder, realLadderProblems, serializeRealLadder, type RealLevel,
} from "./real-ladder";
import { realLevel } from "./real-ladder.fixtures";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const FILE = fileURLToPath(new URL("./real-ladder.json", import.meta.url));
const HASH = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const manifest = (...levels: RealLevel[]) => ({ version: 1, levels });
const valid = () => manifest(realLevel("3", { links: { 8: ["3-7", "2-20"] } }), { ...realLevel("4", { untested: [2, 3], links: { 1: ["3-20"] } }), snapshotHash: HASH });

describe("the committed manifest", () => {
  it("is valid, holds only Levels 1 to 12, and is the exact text the exporter writes (sorted keys, LF)", () => {
    const text = readFileSync(FILE, "utf8");
    expect(realLadderProblems(JSON.parse(text))).toEqual([]);
    expect(serializeRealLadder(REAL_LADDER)).toBe(text);
    expect(text).not.toMatch(/\r/);
    expect(REAL_LADDER.levels.every((level) => /^(?:[1-9]|1[0-2])$/.test(level.name))).toBe(true);
  });

  it("holds no key but version, levels, name, snapshotHash, groups, keyTopic, topics, code, tested and buildsOn", () => {
    const keys = new Set<string>();
    JSON.parse(readFileSync(FILE, "utf8"), (key, value: unknown) => {
      if (key !== "" && !/^\d+$/.test(key)) keys.add(key);
      return value;
    });
    for (const key of keys) expect(["version", "levels", "name", "snapshotHash", "groups", "keyTopic", "topics", "code", "tested", "buildsOn"]).toContain(key);
  });
});

describe("the manifest check", () => {
  it("accepts levels with real groups, tested flags, links and an optional snapshot hash", () => {
    expect(realLadderProblems(valid())).toEqual([]);
    expect(realLadderProblems(manifest())).toEqual([]);
  });

  it.each(["title", "test", "sheets", "basis", "notes", "questions", "prompt", "answer", "limits", "reference"])(
    "refuses private bank content: %s on a level, a group or a topic, and at the top",
    (field) => {
      const withTopic = valid();
      Object.assign(withTopic.levels[0].topics[2], { [field]: "Adding fractions with unlike denominators" });
      expect(realLadderProblems(withTopic)).toEqual([`levels[0].topics[2].${field} is private bank content: the manifest holds only groups, codes, tested flags and builds-on links.`]);
      const withLevel = valid();
      Object.assign(withLevel.levels[1], { [field]: ["x"] });
      expect(realLadderProblems(withLevel).join("\n")).toMatch(new RegExp(`levels\\[1\\]\\.${field} is private bank content`));
      const withGroup = valid();
      Object.assign(withGroup.levels[0].groups[1], { [field]: { note: SENTINEL } });
      expect(realLadderProblems(withGroup).join("\n")).toMatch(new RegExp(`levels\\[0\\]\\.groups\\[1\\]\\.${field} is private`));
      expect(realLadderProblems({ ...valid(), [field]: 1 }).join("\n")).toMatch(new RegExp(`manifest\\.${field} is private`));
      expect(PRIVATE_FIELDS).toContain(field);
    },
  );

  it("refuses any other unknown key, at every depth", () => {
    const m = valid() as unknown as { levels: Rec[] };
    recs(m.levels[0].topics)[0].hint = "x";
    m.levels[1].id = "synth-test-a";
    expect(realLadderProblems(m)).toEqual(["levels[0].topics[0].hint is not a manifest field.", "levels[1].id is not a manifest field."]);
    expect(realLadderProblems({ ...valid(), exportedAt: "2026-12-07" })).toEqual(["manifest.exportedAt is not a manifest field."]);
  });

  it.each<[string, (m: ReturnType<typeof valid>) => void, RegExp]>([
    ["a level name with words", (m) => { m.levels[0].name = "Level 3"; }, /name must be a level from "1" to "12"/],
    ["a level past 12", (m) => { m.levels[1] = realLevel("13"); }, /name must be a level from "1" to "12"/],
    ["Calc 1", (m) => { m.levels[1] = realLevel("Calc 1"); }, /name must be a level/],
    ["a topic code with a title in it", (m) => { m.levels[0].topics[0].code = "3-1 Place value"; }, /topics\[0\]\.code must be "3-1"/],
    ["a topic out of place", (m) => { m.levels[0].topics[0].code = "3-2"; }, /topics\[0\]\.code must be "3-1"/],
    ["a link with words", (m) => { m.levels[0].topics[4].buildsOn = ["see the times-table sheet"]; }, /not a topic code/],
    ["a snapshot hash that is not hex", (m) => { (m.levels[1] as RealLevel).snapshotHash = "Grade 4 fractions unit"; }, /snapshotHash must be a lowercase hex hash/],
    ["a tested flag that is not a boolean", (m) => { (m.levels[0].topics[3] as unknown as Rec).tested = "yes"; }, /tested must be true or false/],
    ["two groups", (m) => { m.levels[0].groups.pop(); }, /groups must list 3 groups/],
    ["groups that stop short of the last topic", (m) => { m.levels[0].groups[2].keyTopic = 19; }, /last group must end at the last topic \(20\)/],
    ["groups out of order", (m) => { m.levels[0].groups[1].keyTopic = 5; }, /keyTopic must be a whole number above the group before's/],
    ["an untested key topic", (m) => { m.levels[0].topics[6].tested = false; }, /topics\[6\] is a key topic and must be tested/],
    ["three links", (m) => { m.levels[0].topics[9].buildsOn = ["3-1", "3-2", "3-3"]; }, /at most 2 different topic codes/],
    ["a link to the topic itself or above", (m) => { m.levels[0].topics[4].buildsOn = ["3-5"]; }, /builds on 3-5, which is not below it/],
    ["a link to a higher level", (m) => { m.levels[0].topics[4].buildsOn = ["4-1"]; }, /builds on 4-1, which is not below it/],
    ["a link to an untested topic", (m) => { m.levels[1].topics[9].buildsOn = ["4-2"]; }, /Topic 4-10 builds on 4-2, which is not tested/],
    ["a link to a topic its level does not have", (m) => { m.levels[1].topics[0].buildsOn = ["3-21"]; }, /Topic 4-1 builds on 3-21, which its level does not have/],
    ["levels out of order", (m) => { m.levels.reverse(); }, /lowest first, each level once/],
    ["a level twice", (m) => { m.levels[1] = realLevel("3"); }, /lowest first, each level once/],
    ["another version", (m) => { (m as Rec).version = 2; }, /manifest\.version must be 1/],
  ])("refuses %s", (_name, change, problem) => {
    const m = valid();
    change(m);
    expect(realLadderProblems(m).join("\n")).toMatch(problem);
    expect(() => parseRealLadder(m)).toThrow(problem);
  });

  it("refuses more than 12 levels, and what is not a manifest", () => {
    expect(realLadderProblems(manifest(...Array.from({ length: 13 }, (_, i) => realLevel(String(i + 1)))))).toEqual(["manifest.levels must list at most 12 levels."]);
    expect(realLadderProblems(null)).toEqual(["The manifest is not an object."]);
    expect(realLadderProblems([])).toEqual(["The manifest is not an object."]);
  });

  it("writes keys sorted at every depth, two-space indent and one LF at the end, the same every time", () => {
    const text = serializeRealLadder(parseRealLadder(valid()));
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).not.toMatch(/\r/);
    expect(text.indexOf('"levels"')).toBeLessThan(text.indexOf('"version"'));
    expect(text.indexOf('"buildsOn"')).toBeLessThan(text.indexOf('"code"'));
    expect(serializeRealLadder(JSON.parse(text) as ReturnType<typeof parseRealLadder>)).toBe(text);
  });
});

const engineTopic = (id: string, key: boolean, tested: boolean, buildsOn: string[] = []) =>
  ({ id, key, tested, buildsOn, questions: tested ? [{ id: `${id}/q1`, prompt: `What is 7 x 8? (${id})` }] : [] });

describe("extractLadderStructure", () => {
  const ladder: Ladder = [
    {
      id: "level-calc", name: "Calc 1",
      groups: [{ id: "c1", topics: [engineTopic("Calc 1-1", true, true)] }, { id: "c2", topics: [engineTopic("Calc 1-2", true, true)] }, { id: "c3", topics: [engineTopic("Calc 1-3", true, true)] }],
    },
    {
      id: "level-4", name: "4",
      groups: [
        { id: "g1", topics: [engineTopic("4-1", false, true, ["3-3"]), engineTopic("4-2", true, true, ["4-1"])] },
        { id: "g2", topics: [engineTopic("4-3", false, false), engineTopic("4-4", true, true, ["4-2", "Calc 1-1"])] },
        { id: "g3", topics: [engineTopic("4-5", true, true)] },
      ],
    },
    {
      id: "level-3", name: "3",
      groups: [{ id: "g1", topics: [engineTopic("3-1", true, true)] }, { id: "g2", topics: [engineTopic("3-2", true, true)] }, { id: "g3", topics: [engineTopic("3-3", true, true, ["3-1"])] }],
    },
  ];

  it("keeps Levels 1 to 12 lowest first, their groups' key topics, codes, tested flags and links to those levels, and nothing else", () => {
    expect(extractLadderStructure(ladder, [{ levelId: "level-4", contentHash: HASH }])).toEqual({
      version: 1,
      levels: [
        { name: "3", groups: [{ keyTopic: 1 }, { keyTopic: 2 }, { keyTopic: 3 }], topics: [
          { code: "3-1", tested: true, buildsOn: [] }, { code: "3-2", tested: true, buildsOn: [] }, { code: "3-3", tested: true, buildsOn: ["3-1"] },
        ] },
        { name: "4", snapshotHash: HASH, groups: [{ keyTopic: 2 }, { keyTopic: 4 }, { keyTopic: 5 }], topics: [
          { code: "4-1", tested: true, buildsOn: ["3-3"] }, { code: "4-2", tested: true, buildsOn: ["4-1"] }, { code: "4-3", tested: false, buildsOn: [] },
          { code: "4-4", tested: true, buildsOn: ["4-2"] }, { code: "4-5", tested: true, buildsOn: [] },
        ] },
      ],
    });
    const text = serializeRealLadder(extractLadderStructure(ladder));
    expect(text).not.toMatch(/7 x 8|q1|prompt|question|level-3|Calc/);
  });

  it("refuses a ladder whose topic codes are not the level's display codes", () => {
    const odd: Ladder = [{ ...ladder[2], groups: [{ id: "g", topics: [engineTopic("Adding fractions", true, true)] }, ...ladder[2].groups.slice(1)] }];
    expect(() => extractLadderStructure(odd)).toThrow(/code must be "3-1"/);
  });
});

/** The draft with the made-up source on the level and every topic (each also has a title and test questions). */
function withNotes(draft: Rec): Rec {
  const copy = structuredClone(draft);
  const note = (one: Rec) => Object.assign(one, { basis: { source: SENTINEL } });
  note(copy);
  for (const topic of recs(copy.topics)) note(topic);
  return copy;
}

/** Levels frozen for the placement test only (UNI-330), with titles, test questions and notes. */
async function frozenTestLevels(store: BankStore, names: readonly string[]) {
  for (const name of names) {
    const draft = withNotes(withOwnPrompts(named(testOnlyDraft(`a26-${name}`), name), `L${name}`));
    if (name !== names[0]) recs(draft.topics)[7].buildsOn = [`${name}-7`, `${Number(name) - 1}-20`];
    const imported = await importDraft(draft, store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(store, String((draft.level as Rec).id), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
}

describe("export from the frozen bank", () => {
  it("reads test-only snapshots through readLadder and keeps only their structure, the same text every time", async () => {
    const store = memoryBankStore();
    await frozenTestLevels(store, ["3", "4", "5"]);
    const read = await readLadder(store);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    // The ladder the placement test reads holds each level's own test questions; none of them may reach the manifest.
    expect(JSON.stringify(read.ladder)).toMatch(/"prompt":"L4: /);

    const exported = await exportRealLadder(store);
    if (!exported.ok) throw new Error(exported.problems.join("\n"));
    expect(exported.manifest).toEqual(extractLadderStructure(read.ladder, read.versions));
    expect(exported.manifest.levels.map((level) => level.name)).toEqual(["3", "4", "5"]);
    expect(exported.manifest.levels.map((level) => level.snapshotHash)).toEqual(read.versions.map((pin) => pin.contentHash));
    const four = exported.manifest.levels[1];
    expect(four.groups).toEqual([{ keyTopic: 7 }, { keyTopic: 13 }, { keyTopic: 20 }]);
    expect(four.topics[7]).toEqual({ code: "4-8", tested: true, buildsOn: ["4-7", "3-20"] });
    // Level 3's link to Level 2, which is not frozen, is left out, as the ladder reader leaves it out.
    expect(exported.manifest.levels[0].topics[7].buildsOn).toEqual(["3-7"]);
    expect(exported.lines).toEqual(["Real structure: Levels 3, 4, 5 (60 topics).", "Invented until frozen: Levels 1, 2, 6, 7, 8, 9, 10, 11, 12."]);

    expect(exported.text).not.toContain(SENTINEL);
    expect(exported.text).not.toMatch(/Invented topic|L3:|L4:|Test admin|synth-|prompt|basis|title|sheets|test-\d/);
    const again = await exportRealLadder(store);
    expect(again.ok && again.text).toBe(exported.text);
  });

  it("gives the reader's problems when there is no frozen level", async () => {
    const exported = await exportRealLadder(memoryBankStore());
    expect(exported.ok).toBe(false);
    if (!exported.ok) expect(exported.problems.join("\n")).toMatch(/No level is frozen yet/);
  });
});
