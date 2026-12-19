import { describe, expect, it } from "vitest";
import level10 from "../../../docs/workbook-v2-levels/level-10/placement-draft.json";
import level2 from "../../../docs/workbook-v2-levels/level-2/placement-draft.json";
import level9 from "../../../docs/workbook-v2-levels/level-9/placement-draft.json";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { checkDraft } from "./draft";
import { ladderLevelOf } from "./ladder-level";
import { ladderProblems } from "./ladder";
import { testReport, withTestedFlags } from "./test-topics";

const above = [level9, level10].map((draft) => testReport(draft));
const taken = new Set(above.flatMap(({ keys }) => [...keys]));
const report = testReport(level2, { taken });
const KEY_TOPICS = ["2-7", "2-14", "2-20"];
const FACT_TOPICS = ["2-1", "2-11", "2-12"];

interface Sum { id: string; a: number; b: number; sign: "+" | "-"; answer: number }
function served(): Map<string, Sum[]> {
  const read = ladderLevelOf(withTestedFlags(level2, report), "level-2", "2", SHAPES, taken);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  const { level, answers } = read.read;
  return new Map(level.groups.flatMap(({ topics }) => topics).map(({ id, questions }) => [id, questions.map(({ id: question, prompt }) => {
    const match = /^\D*(\d+)\s*([+\-−–])\s*(\d+)\D*$/.exec(prompt.replaceAll("\n", " "));
    if (!match) throw new Error(`${id} asks ${JSON.stringify(prompt)}`);
    const key = answers[question];
    expect(markAnswerV2(key.boxes, key), prompt).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2([String(Number(key.boxes[0]) + 1)], key), prompt).toMatchObject({ ok: true, right: false });
    return { id: question, a: Number(match[1]), b: Number(match[3]), sign: match[2] === "+" ? "+" as const : "-" as const, answer: Number(key.boxes[0]) };
  })]));
}

const digit = (n: number, place: number) => Math.floor(n / 10 ** place) % 10;
function passes({ a, b, sign }: Sum): [boolean, boolean] {
  const ones = sign === "+" ? digit(a, 0) + digit(b, 0) > 9 : digit(a, 0) < digit(b, 0);
  const tens = sign === "+" ? digit(a, 1) + digit(b, 1) + Number(ones) > 9 : digit(a, 1) < digit(b, 1) + Number(ones);
  return [ones, tens];
}
const digits = (n: number) => String(n).length;
const passed = (sum: Sum) => passes(sum).filter(Boolean).length;
const adds = ({ sign }: Sum) => sign === "+";
const PROMISES: Record<string, (sum: Sum) => boolean> = {
  "2-1": (q) => adds(q) && q.answer <= 20,
  "2-2": (q) => adds(q) && digits(q.a) === 2 && digits(q.b) === 1 && !passes(q)[0],
  "2-3": (q) => adds(q) && digits(q.a) === 2 && digits(q.b) === 1 && passes(q)[0] && q.answer < 100,
  "2-4": (q) => adds(q) && digits(q.a) === 2 && q.b % 10 === 0 && q.answer < 100,
  "2-5": (q) => adds(q) && digits(q.b) === 2 && !passes(q)[0] && q.answer < 100,
  "2-6": (q) => adds(q) && digits(q.b) === 2 && passes(q)[0] && q.answer < 100,
  "2-7": (q) => adds(q) && digits(q.a) === 2 && digits(q.b) === 2 && q.answer > 100,
  "2-8": (q) => adds(q) && digits(q.a) === 3 && passed(q) === 0,
  "2-9": (q) => adds(q) && digits(q.a) === 3 && passed(q) === 1,
  "2-10": (q) => adds(q) && digits(q.a) === 3 && passed(q) === 2,
  "2-11": (q) => !adds(q) && q.a <= 10,
  "2-12": (q) => !adds(q) && q.a > 10 && q.a < 20,
  "2-13": (q) => !adds(q) && digits(q.a) === 2 && !passes(q)[0],
  "2-14": (q) => !adds(q) && digits(q.a) === 2 && passes(q)[0] && q.a % 10 > 0 && q.answer >= 10,
  "2-15": (q) => !adds(q) && digits(q.a) === 2 && passes(q)[0] && (q.a % 10 === 0 || q.answer < 10),
  "2-16": (q) => digits(q.a) === 2 && digits(q.b) === 2,
  "2-17": (q) => !adds(q) && digits(q.a) === 3 && passed(q) === 0,
  "2-18": (q) => !adds(q) && digits(q.a) === 3 && passed(q) === 1 && digit(q.a, 1) > 0,
  "2-19": (q) => !adds(q) && digits(q.a) === 3 && passed(q) === 2 && digit(q.a, 1) > 0,
  "2-20": (q) => !adds(q) && digits(q.a) === 3 && passed(q) === 2 && digit(q.a, 1) === 0,
};

function tooAlike(topic: string, one: Sum, two: Sum): string | null {
  if (one.sign !== two.sign) return null;
  const gap = (left: number, right: number) => Math.abs(left - right);
  if (FACT_TOPICS.includes(topic)) {
    if (one.sign === "+" && one.a === two.b && one.b === two.a) return "the same fact turned around";
    const others = [...(one.a === two.a ? [gap(one.b, two.b)] : []), ...(one.b === two.b ? [gap(one.a, two.a)] : []),
      ...(one.sign === "+" && one.a === two.b ? [gap(one.b, two.a)] : []), ...(one.sign === "+" && one.b === two.a ? [gap(one.a, two.b)] : [])];
    return others.includes(1) ? "a run of facts" : null;
  }
  if (one.a === two.a && gap(one.b, two.b) < 20) return "the same first number, and second numbers close together";
  if (one.b === two.b && gap(one.a, two.a) < 20) return "the same second number, and first numbers close together";
  return gap(one.answer, two.answer) <= 1 ? "answers equal or one apart" : null;
}

describe("Level 2 placement draft", () => {
  it("meets the bank's rules with 240 different questions and no workbook sheets", () => {
    expect(checkDraft(level2)).toMatchObject({ ok: true });
    expect(ladderProblems(level2)).toEqual([]);
    expect(report.problems).toEqual([]);
    expect(report.keys.size).toBe(240);
    expect(report.topics).toHaveLength(20);
    const extended: Record<string, number> = { "2-8": 12, "2-9": 12, "2-10": 16 };
    for (const { code, key, questions, tested } of report.topics) {
      expect({ code, key, questions, tested }).toEqual({ code, key: KEY_TOPICS.includes(code), questions: KEY_TOPICS.includes(code) ? 20 : extended[code] ?? 10, tested: true });
    }
    expect(level2.sheets).toEqual([]);
    expect(level2.topics.every(({ sheets }) => sheets.length === 0)).toBe(true);
  });

  it("adds exactly the approved sums without repeating an existing operand pair in either order", () => {
    const additions = [...served()].flatMap(([topic, rows]) => rows.filter(({ sign }) => sign === "+").map((row) => ({ ...row, topic })));
    const pair = ({ a, b }: Sum) => [Math.min(a, b), Math.max(a, b)].join("+");
    const isNew = ({ id }: Sum) => id.split("/").at(-1)?.startsWith("e2-add-");
    const seen = new Set(additions.filter((row) => !isNew(row)).map(pair));
    const added = additions.filter(isNew);
    expect(added.map(({ topic, a, b, answer }) => [topic, a, b, answer])).toEqual([
      ["2-8", 241, 528, 769], ["2-8", 516, 342, 858],
      ["2-9", 348, 217, 565], ["2-9", 173, 284, 457],
      ["2-10", 268, 157, 425], ["2-10", 374, 259, 633], ["2-10", 487, 246, 733],
      ["2-10", 569, 174, 743], ["2-10", 625, 287, 912], ["2-10", 356, 247, 603],
    ]);
    for (const row of added) {
      expect(seen.has(pair(row)), row.id).toBe(false);
      seen.add(pair(row));
    }
  });

  it("repeats no question of the higher drafts", () => {
    expect([...report.keys].filter((key) => taken.has(key))).toEqual([]);
  });

  it("works out every answer again, and asks only what each topic's name says", () => {
    const topics = served();
    expect([...topics.keys()]).toEqual(Object.keys(PROMISES));
    for (const [topic, sums] of topics) {
      for (const sum of sums) {
        const shown = `${topic}: ${sum.a} ${sum.sign} ${sum.b}`;
        expect(sum.sign === "+" ? sum.answer - sum.b === sum.a : sum.answer + sum.b === sum.a, shown).toBe(true);
        expect(PROMISES[topic](sum), shown).toBe(true);
      }
    }
  });

  it("keeps the variety checks with only the specific differences from the approved additions", () => {
    const alike: string[] = [];
    for (const [topic, sums] of served()) {
      sums.forEach((one, i) => sums.slice(i + 1).forEach((two) => {
        const why = tooAlike(topic, one, two);
        if (why) alike.push(`${topic}: ${one.a} ${one.sign} ${one.b} and ${two.a} ${two.sign} ${two.b}: ${why}`);
      }));
      const repeated = FACT_TOPICS.includes(topic) ? sums.map(({ answer }) => String(answer)) : sums.map(({ a, b, sign }) => {
        const ones = [a % 10, b % 10];
        return `${sign}${(sign === "+" ? ones.toSorted((x, y) => x - y) : ones).join()}`;
      });
      for (const fact of new Set(repeated)) {
        const count = repeated.filter((key) => key === fact).length;
        if (count > 2) alike.push(`${topic}: ${fact} occurs ${count} times`);
      }
    }
    expect(alike).toEqual([
      "2-10: 385 + 247 and 374 + 259: answers equal or one apart",
      "2-10: +6,7 occurs 4 times",
      "2-10: +4,9 occurs 3 times",
    ]);
  });
});
