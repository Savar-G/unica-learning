import { beforeAll, describe, expect, it, vi } from "vitest";
import { formsForQuestion } from "@/lib/workbook-v2/checks/solution-forms";
import { requiredSolutions } from "@/lib/workbook-v2/checks/solution-coverage";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { planStoredBook } from "./replay";
import { taughtFormsOf } from "./taught-forms";
import { inventedChild, topicStarts, twoBooks, type CohortRow } from "./two-book-cohort.fixtures";

vi.mock("server-only", () => ({}));

// The prototype of taught-forms.ts. Off by default: a book then asks for the same Solutions, and saves the same input, as before.
const snapshot = inventedNewRulesLevelFive();
const start = topicStarts(snapshot).find(({ code }) => code === "5-13")!;
const read = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const solutions = (bytes: Uint8Array) => {
  const plan = planStoredBook(read(bytes));
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { plan, forms: plan.pages.flatMap(page => [...page.workedSolutionForms ?? []]) };
};

let off: CohortRow, on: CohortRow;
beforeAll(async () => {
  off = await twoBooks(snapshot, 0, start, "repeats");
  on = await twoBooks(snapshot, 0, start, "repeats", true);
}, 120_000);

describe("the forms an issued book taught", () => {
  it("adds nothing to a saved input while the switch is off", () => {
    expect(off.books.map(book => book.outcome)).toEqual(["published", "published"]);
    for (const bytes of off.inputs) expect(read(bytes).book).not.toHaveProperty("taughtForms");
  });

  it("gives the first book the same saved input with the switch on, since nothing was issued before it", () => {
    expect(Buffer.from(on.inputs[0]).equals(Buffer.from(off.inputs[0]))).toBe(true);
  });

  it("saves in the second book the forms with a printed Solution in the first", () => {
    const taught = [...new Set(solutions(on.inputs[0]).forms)].sort();
    expect(taught.length).toBeGreaterThan(0);
    expect(read(on.inputs[1]).book.taughtForms).toEqual(taught);
    expect(taughtFormsOf(inventedChild(0), [on.inputs[0]])).toEqual(taught);
  });

  it("counts no book of another child, and no input that it cannot read or plan again", () => {
    const broken = read(on.inputs[0]);
    broken.snapshot.sheets[0].front.template = "no-such-template";
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    expect(taughtFormsOf(inventedChild(1), [on.inputs[0]])).toEqual([]);
    expect(taughtFormsOf(inventedChild(0), [bytes(broken), bytes({}), new Uint8Array([123])])).toEqual([]);
    expect(taughtFormsOf(inventedChild(0), [])).toEqual([]);
  });

  it("leaves out only the taught forms of new sheets, never a topic opener or a repeated sheet", () => {
    const { plan } = solutions(off.inputs[1]);
    const sheets = plan.source.sheets.map(entry => ({ ...entry, levelName: "5", qr: { front: "front", back: "back" },
      items: plan.items.filter(item => item.sheetId === entry.sheet.id) }));
    const opens = (requirement: { reasons: string[] }) => requirement.reasons.includes("the topic opener");
    const all = new Set(sheets.flatMap(({ items }) => items.flatMap(item => formsForQuestion(item).map(form => form.id))));
    const before = requiredSolutions(sheets), after = requiredSolutions(sheets, [], all);
    const openers = [...before.values()].filter(opens).length;
    expect([...after.values()].filter(opens)).toHaveLength(openers);
    expect([...after.values()].filter(requirement => requirement.attempt === 1 && !opens(requirement))).toEqual([]);
    const repeated = [...before.values()].filter(requirement => requirement.attempt > 1);
    expect(repeated.length).toBeGreaterThan(0);
    const askedAgain = [...after.values()].filter(requirement => requirement.attempt > 1);
    expect(askedAgain.length).toBeGreaterThanOrEqual(repeated.length);
  });

  it("refuses a saved list that is not sorted, has a name twice, or belongs to a book without content rules", () => {
    const saved = read(on.inputs[1]);
    const problems = (change: object) => {
      const plan = planBook({ snapshot: saved.snapshot, book: { ...saved.book, ...change } });
      return plan.ok ? [] : plan.problems;
    };
    const message = expect.stringContaining("taughtForms must be a sorted list");
    for (const taughtForms of [["b", "a"], ["a", "a"], [], ["A form"], "a"]) expect(problems({ taughtForms })).toContainEqual(message);
    expect(problems({ contentRules: undefined })).not.toEqual([]);
  });
});
