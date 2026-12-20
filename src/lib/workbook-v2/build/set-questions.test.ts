import { describe, expect, it } from "vitest";
import { historyFromBooks } from "../assemble/plan-book";
import { testBookletSnapshot } from "../assemble/test-booklet-snapshot";
import { hasSetQuestions, setItems, storedQuestion } from "../bank/set-questions";
import { validateSnapshot, type Snapshot, type SnapshotSheet } from "../bank/snapshot";
import { visibleQuestionKeys, visibleSolutionKeys } from "../checks/content-rules";
import { LEVEL_SIX_ONE_NUMBER_CHANGE_ALLOW_LIST } from "../checks/level-six-pin-rules";
import { rowMembership } from "../checks/membership";
import { repeatFindings } from "../checks/repeat-rule";
import { allowsSetQuestionRepeat } from "../checks/set-question-repeats";
import { wordToken, type BookItem, type Side } from "../contract";
import facts from "../fixtures/snapshot-facts.json";
import stories from "../fixtures/snapshot-invented-topic.json";
import { SHAPES } from "../shapes";
import { expressionFace } from "../shapes/fraction";
import { bindSheet } from "../themes/sheets";
import { inventedNewRulesLevelFive } from "../testing/invented-level-five";
import { levelFiveStoriesSnapshot } from "../testing/level-five-repeats";
import { planBook } from "./build-book";
import { freezeContent } from "./freeze-bank";
import { sheetItems } from "./items";
import { setOrder, setQuestionProblems } from "./set-question-check";

type Raw = { topics: { id: string; sheets: string[] }[]; sheets: { id: string; front: Record<string, unknown>; back: Record<string, unknown> }[] };
const SIDES: readonly Side[] = ["front", "back"];
const bankOf = (raw: unknown): Snapshot => {
  const read = validateSnapshot(raw);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read.snapshot;
};

function inOrder<T extends Raw>(level: T): T {
  const { sheets, level: { contentRules } } = bankOf(level);
  if (contentRules) for (const sheet of level.sheets) {
    const own = sheets.get(sheet.id)!, sorted = setOrder(own, setItems(own, 1)!, true);
    for (const side of SIDES) sheet[side].setQuestions = sorted.filter(item => item.side === side).map(item => ({ rowId: item.rowId, question: storedQuestion(item) }));
  }
  return level;
}

function withSets<T extends Raw>(level: T, ids: readonly string[], region?: string): T {
  const part = structuredClone(level);
  part.sheets = ids.map(id => part.sheets.find(sheet => sheet.id === id)!);
  part.topics = part.topics.map(topic => ({ ...topic, sheets: topic.sheets.filter(id => ids.includes(id)) })).filter(topic => topic.sheets.length > 0);
  const plan = planBook({ snapshot: part, book: bookOf(ids, { child: "first-choice", region }) });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  for (const sheet of part.sheets) for (const side of SIDES) {
    sheet[side].setQuestions = plan.items.filter(item => item.sheetId === sheet.id && item.side === side)
      .map(item => ({ rowId: item.rowId, question: storedQuestion(item) }));
  }
  return inOrder(part);
}
function bookOf(ids: readonly string[], { child = "maya", attempt = 1, region, history }: { child?: string; attempt?: number; region?: string; history?: unknown } = {}) {
  return {
    bookId: `book-${child}-${attempt}`, childId: child, ...(region && { region }), ...(history ? { history } : {}),
    sheets: ids.map((sheetId, i) => ({ sheetId, attempt, startsDay: i === 0, qr: { front: `qr-${i}-front`, back: `qr-${i}-back` } })),
  };
}
const asked = (items: readonly BookItem[]) => items.map(item => [item.sheetId, item.side, item.number, item.rowId, storedQuestion(item), item.answer.parts]);
const planned = (snapshot: unknown, book: unknown) => {
  const plan = planBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan;
};
const repeatsOf = (plan: ReturnType<typeof planned>, items = plan.items) =>
  repeatFindings({ ...plan.source, items }, item => ({ sheet: item.sheetId, page: 1, slot: `slot-${item.number}` }), rowMembership()).map(({ rule }) => rule);
const swap = <T,>(list: readonly T[], a: number, b: number) => list.map((one, i) => i === a ? list[b] : i === b ? list[a] : one);

const FIVE = ["invented-2-1", "invented-2-2", "invented-5-6", "invented-16-1"];
const five = withSets(inventedNewRulesLevelFive() as unknown as Raw, FIVE);
const drawnFive = { ...five, sheets: five.sheets.map(sheet => ({ ...sheet, ...Object.fromEntries(SIDES.map(side => {
  return [side, Object.fromEntries(Object.entries(sheet[side]).filter(([key]) => key !== "setQuestions"))];
})) })) };

describe("the set questions of a page", () => {
  it("prints the same questions for every child and on a redo, where a drawn page changes them", () => {
    const first = planned(five, bookOf(FIVE));
    const history = historyFromBooks([{ record: { bookId: "book-maya-1" }, items: first.items }]);
    const redo = planned(five, bookOf(FIVE, { attempt: 2, history: { childId: "maya", ...history } }));
    expect(asked(redo.items)).toEqual(asked(first.items));
    expect(asked(planned(five, bookOf(FIVE, { child: "leo" })).items)).toEqual(asked(first.items));
    expect(redo.items[0].id).toBe("invented-2-1/2/front/1");
    expect([repeatsOf(first), repeatsOf(redo)]).toEqual([[], []]);

    const drawn = planned(drawnFive, bookOf(FIVE));
    expect(asked(planned(drawnFive, bookOf(FIVE, { child: "leo" })).items)).not.toEqual(asked(drawn.items));
  });

  it("is refused in a book that prints another question, another order or one of its questions twice", () => {
    const plan = planned(five, bookOf(FIVE));
    expect(repeatsOf(plan, swap(plan.items, 0, 1))).toContain("set-questions");
    const other = planned(drawnFive, bookOf(FIVE, { child: "leo" })).items;
    expect(repeatsOf(plan, other)).toContain("set-questions");

    const twice = structuredClone(five);
    twice.sheets[1].front.setQuestions = twice.sheets[0].front.setQuestions;
    const read = planBook({ snapshot: { ...twice, sheets: twice.sheets.map((sheet, i) => i === 1 ? { ...sheet, front: { ...structuredClone(twice.sheets[0].front) } } : sheet) }, book: bookOf(FIVE) });
    expect(read).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("repeats an exercise in this book")]) });
  });

  it("changes the hash of its bank, and a bank with none keeps its hash", () => {
    const [set, plain] = [validateSnapshot(five), validateSnapshot(drawnFive)];
    expect(set.ok && plain.ok && set.hash !== plain.hash).toBe(true);
    expect([...bankOf(drawnFive).sheets.values()].some(hasSetQuestions)).toBe(false);
    expect(setQuestionProblems(bankOf(drawnFive))).toEqual([]);
  });

  it.each([
    ["a question outside its row", (set: { rowId: string; question: unknown }[]) => { set[0].question = { left: "9/1", right: "1/1" }; }, "is not a question of the row"],
    ["an unknown row", (set: { rowId: string }[]) => { set[0].rowId = "missing"; }, 'is not a question of the row "missing"'],
    ["a missing question", (set: unknown[]) => { set.pop(); }, "needs 8 set questions and has 7"],
  ])("refuses %s", (_, change, problem) => {
    const broken = structuredClone(five);
    change(broken.sheets[0].front.setQuestions as never);
    expect(validateSnapshot(broken)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining(problem)]) });
  });

  it("refuses a sheet with set questions on one side only", () => {
    const broken = structuredClone(five);
    delete broken.sheets[0].back.setQuestions;
    expect(validateSnapshot(broken)).toEqual({ ok: false, problems: ['Sheet "invented-2-1": a sheet has set questions on both sides or on neither.'] });
  });

  it("prints the authored multiplication and division order only on 5-18 sheet 9 front", () => {
    const mixed = (whole: number, top: number, bottom: number) => ({ whole, top, bottom });
    const rows = [
      { id: "multiply", shape: "frac.mul", items: 4, limits: { bottom: { min: 6, max: 9 }, cancel: "some", wholeAnswer: "allowed" } },
      { id: "divide", shape: "frac.div", items: 4, limits: { bottom: { min: 6, max: 12 }, cancel: "allowed", result: "any" } },
    ].map(row => ({ ...row, limits: { ...row.limits, whole: { min: 1, max: 4 }, left: "mixed", right: "mixed" } }));
    const setQuestions = [
      { rowId: "multiply", question: { left: mixed(3, 1, 6), right: mixed(2, 5, 8) } },
      { rowId: "divide", question: { left: mixed(1, 3, 11), right: mixed(1, 4, 11) } },
      { rowId: "multiply", question: { left: mixed(3, 3, 8), right: mixed(3, 5, 6) } },
      { rowId: "divide", question: { left: mixed(1, 1, 12), right: mixed(3, 9, 10) } },
      { rowId: "multiply", question: { left: mixed(3, 8, 9), right: mixed(3, 2, 7) } },
      { rowId: "divide", question: { left: mixed(3, 4, 7), right: mixed(3, 1, 7) } },
      { rowId: "multiply", question: { left: mixed(3, 5, 9), right: mixed(4, 5, 8) } },
      { rowId: "divide", question: { left: mixed(4, 7, 9), right: mixed(4, 3, 10) } },
    ];

    const printedFront = (sheetNumber: number) => {
      const level = inventedNewRulesLevelFive();
      const topic = level.topics.find(({ code }) => code === "5-18")!;
      const source = level.sheets.find(({ id }) => id === topic.sheets[sheetNumber - 1])!;
      const id = `l5-t18-s0${sheetNumber}`;
      const raw = withSets({
        ...level,
        topics: [{ ...topic, sheets: [id] }],
        sheets: [{ ...source, id }],
      } as unknown as Raw, [id]);
      raw.sheets[0].front = { ...raw.sheets[0].front, rows, setQuestions };
      const plan = planned(inOrder(raw), { ...bookOf([id]), pageLayout: "level-5-compact" });
      const front = plan.pages.find(({ side }) => side === "front")!;
      const itemsById = new Map(plan.items.map(item => [item.id, item]));
      return front.regions.filter(({ role }) => role === "label").map(({ item }) => itemsById.get(item!)!);
    };

    const sheet9 = printedFront(9);
    expect(sheet9.map(({ rowId, question }) => ({ rowId, question }))).toEqual(setQuestions);
    expect(printedFront(1).map(({ rowId }) => rowId)).toEqual([
      "multiply", "multiply", "multiply", "multiply", "divide", "divide", "divide", "divide",
    ]);
  });
});

describe("the check of the set questions of a level before it is frozen", () => {
  it("refuses printed answers and pairs that vary only by a terminal digit on Level 6 set pages", () => {
    const side = (id: string, expressions: string[]) => ({
      template: "working-math-6", instruction: "Work out each expression.", rowOrder: "authored",
      rows: [{ id, shape: "frac.expression", items: expressions.length, limits: { expressions } }],
      setQuestions: expressions.map(expression => ({ rowId: id, question: { expression } })),
    });
    const snapshot = {
      format: 1, id: "set-print-test", level: { id: "level-6", name: "6" },
      topics: [{ id: "set-print", code: "6-2", title: "Fraction practice", sheets: ["set-print-one"] }],
      sheets: [{ id: "set-print-one", firstPage: 21, front: side("practice", ["2/5 - 1/5", "2/5 - 1/7"]),
        back: side("review", ["3/4 + 1/6"]) }],
    };
    expect(freezeContent(snapshot).problems).toEqual([]);
    expect(freezeContent({ ...snapshot, level: { ...snapshot.level, checkPrintedSetQuestions: true } }).problems).toEqual(expect.arrayContaining([
      'Sheet "set-print-one", front, question 1 prints its expected answer "1/5".',
      'Sheet "set-print-one", front, questions 1 and 2 differ only in the last digit of one number.',
    ]));
  });

  it("admits introductory LCM trios whose largest input is a multiple of both others", () => {
    const triple = { a: 3, b: 4, c: 24 };
    const side = (id: string, question: typeof triple) => ({
      template: "working-math-6", instruction: "Find the least common multiple.",
      rows: [{ id, shape: "lcm.three", items: 1, limits: {
        numbers: { min: 2, max: 36 }, multiple: { min: 4, max: 36 }, form: "given-multiple",
      } }],
      setQuestions: [{ rowId: id, question }],
    });
    const draft = {
      format: 1, id: "lcm-given-multiple",
      level: { id: "level-6", name: "6", checkPrintedSetQuestions: true, checkPrintedPinVariety: true },
      topics: [{ id: "lcm", code: "6-4", title: "Least common multiples", sheets: ["lcm-intro"] }],
      sheets: [{ id: "lcm-intro", firstPage: 61, front: side("practice", triple),
        back: side("review", { a: 5, b: 7, c: 35 }) }],
    };
    expect(freezeContent(draft).problems).toEqual([]);
    draft.sheets[0].front.rows[0].limits.form = "nested";
    expect(freezeContent(draft).problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/not a question of the row/),
    ]));
  });

  it("limits the one-number-change allowance to the four reviewed LCM faces", () => {
    expect(LEVEL_SIX_ONE_NUMBER_CHANGE_ALLOW_LIST).toEqual([
      "l6-t04-s02/front", "l6-t04-s02/back", "l6-t04-s03/front", "l6-t04-s03/back",
    ]);
  });

  it("still rejects consecutive near-copies on an allowed LCM face", () => {
    const side = (id: string, triples: { a: number; b: number; c: number }[]) => ({
      template: "working-math-6", instruction: "Find the least common multiple.", rowOrder: "authored",
      rows: triples.map((_, i) => ({ id: `${id}-${i}`, shape: "lcm.three", items: 1, limits: {
        numbers: { min: 2, max: 36 }, multiple: { min: 4, max: 120 }, form: "shared-factor",
      } })),
      setQuestions: triples.map((question, i) => ({ rowId: `${id}-${i}`, question })),
    });
    const first = { a: 6, b: 8, c: 10 };
    const second = { a: 6, b: 8, c: 20 };
    const spacer = { a: 6, b: 9, c: 15 };
    const snapshot = {
      format: 1, id: "set-print-lcm-allowance",
      level: { id: "level-6", name: "6", checkPrintedSetQuestions: true, checkPrintedPinVariety: true },
      topics: [{ id: "lcm", code: "6-4", title: "Least common multiples", sheets: ["l6-t04-s02"] }],
      sheets: [{ id: "l6-t04-s02", firstPage: 63, front: side("practice", [first, second, spacer]),
        back: side("review", [{ a: 4, b: 6, c: 14 }]) }],
    };
    expect(freezeContent(snapshot).problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/front, Q2: one-number-change/),
    ]));
    snapshot.sheets[0].front = side("practice", [first, spacer, second]);
    expect(freezeContent(snapshot).problems).toEqual([]);
  });

  it("rejects a near-copy across the sheet, a shared group, and a result given in the Solution", () => {
    const side = (id: string, expressions: string[]) => ({
      template: "working-math-6", instruction: "Work out each expression.", rowOrder: "authored",
      rows: [{ id, shape: "frac.expression", items: expressions.length, limits: { expressions: [...expressions].sort() } }],
      setQuestions: expressions.map(expression => ({ rowId: id, question: { expression } })),
    });
    const snapshot = {
      format: 1, id: "set-print-two-rules", level: { id: "level-6", name: "6", checkPrintedSetQuestions: true, checkPrintedPinVariety: true },
      topics: [{ id: "set-print", code: "6-11", title: "Grouped practice", sheets: ["set-print-one"] }],
      sheets: [{ id: "set-print-one", firstPage: 201,
        front: { ...side("practice", ["(2/3 + 1/12) × (1/4 + 1/3)"]), template: "example-book-working-math-6",
          authoredExample: { equation: "(3/4 + 1/2) × (1/5 + 2/5) = 1 1/4 × 3/5 = 3/4",
            explanation: "Multiply the sums." } },
        back: side("review", ["(5/12 + 1/4) × (1/3 + 1/12)", "(1/5 + 2/5) × (1/3 + 1/2)"]),
      }],
    };
    expect(freezeContent(snapshot).problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/front, Solution: answer-equals-given/),
      expect.stringMatching(/back, Q1: one-number-change.*p201 Q1/),
      expect.stringMatching(/back, Q2: one-number-change.*share/),
    ]));
    snapshot.sheets[0].front.authoredExample.equation = "(9/10 + 7/20) × (1/5 + 2/5) = 1 1/4 × 3/5 = 3/4";
    snapshot.sheets[0].back = side("review", ["(3/8 + 7/24) × (1/6 + 1/4)"]);
    expect(freezeContent(snapshot).problems).toEqual([]);
  });

  it("accepts authored shared-factor sums before nested sums in each 5-6 section", () => {
    const row = (id: string, items: number, relation: "shared" | "multiple") => ({
      id, items, shape: "frac.add",
      limits: { left: "fraction", right: "fraction", bottom: { min: 2, max: 20 },
        whole: { min: 1, max: 9 }, common: { min: 18, max: 30 }, relation, regroup: "any", reduction: "any", pairs: "any" },
    });
    const sum = (rowId: string, a: number, b: number, c: number, d: number) =>
      ({ rowId, question: { operands: [{ whole: 0, top: a, bottom: b }, { whole: 0, top: c, bottom: d }] } });
    const side = { template: "fractions-1x8", instruction: "Add and simplify.", rowOrder: "authored" };
    const front = { ...side, rows: [row("shared", 2, "shared"), row("nested", 2, "multiple")], setQuestions: [
      sum("shared", 5, 6, 7, 10), sum("shared", 5, 6, 7, 15),
      sum("nested", 11, 18, 8, 9), sum("nested", 5, 18, 8, 9),
    ] };
    const back = { ...side, rows: [
      row("review-shared", 1, "shared"), row("review-nested", 1, "multiple"),
      row("practice-shared", 1, "shared"), row("practice-nested", 1, "multiple"),
    ], setQuestions: [
      sum("review-shared", 1, 6, 7, 15), sum("review-nested", 5, 18, 2, 9),
      sum("practice-shared", 5, 6, 1, 10), sum("practice-nested", 7, 18, 8, 9),
    ] };
    const raw = {
      format: 1, id: "shared-first-test", level: { id: "level-5", name: "5", contentRules: "source-content-v1" },
      topics: [{ id: "sums", code: "5-6", title: "Adding fractions", sheets: ["sums-four"] }],
      sheets: [{ id: "sums-four", firstPage: 107, front, back }],
    };

    const snapshot = bankOf(raw);
    expect(setQuestionProblems(snapshot)).toEqual([]);
    const wrong = structuredClone(raw);
    const broken = wrong.sheets[0];
    broken.front.setQuestions = swap(broken.front.setQuestions, 0, 2);
    broken.back.setQuestions = swap(broken.back.setQuestions, 2, 3);
    expect(setQuestionProblems(bankOf(wrong))).toEqual(["front", "back"].map(face =>
      `Sheet "sums-four", ${face}: the set questions are not in the order of the rows, from easy to hard.`));

    const sheet = snapshot.sheets.get("sums-four")!;
    const otherTopic = { ...sheet, topic: { ...sheet.topic, code: "5-5" } };
    const priorOrder = setOrder(otherTopic, setItems(sheet, 1)!, true).filter(item => item.side === "front");
    expect(priorOrder.map(item => item.rowId)).toEqual(["nested", "nested", "shared", "shared"]);
  });

  const problemsOf = (change: (level: Raw) => void, from: Raw = five) => {
    const level = structuredClone(from);
    change(level);
    return setQuestionProblems(bankOf(level));
  };

  it("passes a level whose questions are all different, and the freeze runs it", () => {
    expect(problemsOf(() => {})).toEqual([]);
    const mixed = structuredClone(five);
    for (const side of SIDES) delete mixed.sheets[2][side].setQuestions;
    expect(freezeContent(mixed).problems).toContain('Sheet "invented-5-6" has no set questions, and other sheets of its level do.');
  });

  it("finds a question that two sheets share, also when they are never in one book", () => {
    const found = problemsOf(level => { level.sheets[1].front = { ...structuredClone(level.sheets[0].front), rows: (level.sheets[0].front.rows as object[]).map((row, i) => ({ ...row, id: `copy-${i}` })),
      setQuestions: (level.sheets[0].front.setQuestions as { question: unknown }[]).map(one => ({ ...one, rowId: "copy-0" })) }; });
    expect(found).toHaveLength(8);
    expect(found[0]).toMatch(/^Sheet "invented-2-2", front, question \d asks the same question as Sheet "invented-2-1", front, question \d \(/);
  });

  it("finds a Solution that shows a set question of another sheet", () => {
    const opener = withSets(inventedNewRulesLevelFive() as unknown as Raw, ["invented-4-1", "invented-6-1"]);
    const question = bankOf(opener).sheets.get("invented-6-1")!;
    const item = sheetItems(question, "any", 1)[0];
    const [key] = visibleQuestionKeys(item.face, item.shape, item.question);
    const answer = item.answer.parts[0].value;
    (opener.sheets[0].front.authoredExample as { equation: string }).equation = `${key.split("+").reverse().join(" + ")} = ${answer}`;
    expect(setQuestionProblems(bankOf(opener))).toContainEqual(expect.stringContaining('asks the same question as Sheet "invented-4-1", front, Solution'));
  });

  it("finds a side that is not in the order of a drawn page, and a broken run of a table", () => {
    const level = withSets(facts as unknown as Raw, ["times-facts"]);
    expect(problemsOf(() => {}, level).filter(problem => !problem.includes("asks the same"))).toEqual([]);
    const set = (raw: Raw) => raw.sheets[0].front.setQuestions as { question: unknown }[];
    expect(problemsOf(raw => { raw.sheets[0].front.setQuestions = swap(set(raw), 0, 5); }, level))
      .toContain('Sheet "times-facts", front: the set questions of the row "table-of-5" are not a whole run of its table.');
    const hard = problemsOf(raw => { raw.sheets[0].front.setQuestions = [...set(raw).slice(9), ...set(raw).slice(0, 9)]; }, level);
    expect(hard).toContain('Sheet "times-facts", front: the set questions are not in the order of the rows, from easy to hard.');
  });
});

it("keeps the order that the Level 5 page prints, when that page mixes its rows", () => {
  const row = (id: string, shape: string, items: number, limits: object) => ({ id, shape, items, limits: { bottom: { min: 2, max: 20 }, ...limits } });
  const sum = { common: { min: 12, max: 20 }, relation: "multiple", regroup: "any", reduction: "any", pairs: "any" };
  const level = inventedNewRulesLevelFive() as unknown as Raw;
  const sheet = level.sheets.find(({ id }) => id === "invented-4-9")!;
  for (const side of SIDES) sheet[side] = { ...sheet[side], instruction: "Work out each answer.", template: "book-guided-fractions", rowOrder: "authored", rows: [
    row(`${side}-plain`, "frac.add", 5, { ...sum, whole: { min: 1, max: 9 }, left: "fraction", right: "fraction" }),
    row(`${side}-rewrite`, "frac.rewrite", 1, { target: { min: 12, max: 20 }, mode: "one" }),
    row(`${side}-guided`, "frac.add-both-guided", 1, { ...sum, result: "any" }),
  ] };
  const book = { ...bookOf(["invented-4-9"]), pageLayout: "level-5-compact" };
  const part = { ...level, sheets: [sheet], topics: level.topics.filter(topic => topic.sheets.includes(sheet.id)).map(topic => ({ ...topic, sheets: [sheet.id] })) };
  const drawn = planned(part, book);
  const store = (items: readonly BookItem[]) => ({ ...part, sheets: [{ ...sheet, ...Object.fromEntries(SIDES.map(side => [side, { ...sheet[side],
    setQuestions: items.filter(item => item.side === side).map(item => ({ rowId: item.rowId, question: storedQuestion(item) })) }])) }] });
  const printed = inOrder(store(drawn.items)), plan = planned(printed, book);
  expect(plan.items[2].rowId).toBe("front-rewrite");
  expect(drawn.items[2].rowId).toBe("front-rewrite");
  const questions = (items: readonly BookItem[]) => items.map(item => [item.side, JSON.stringify(storedQuestion(item))].join()).sort();
  expect(questions(plan.items)).toEqual(questions(drawn.items));
  expect([repeatsOf(plan), setQuestionProblems(bankOf(printed))]).toEqual([[], []]);
  const byRow = SIDES.flatMap(side => ["plain", "rewrite", "guided"].flatMap(name => drawn.items.filter(item => item.rowId === `${side}-${name}`)));
  expect(setQuestionProblems(bankOf(store(byRow)))).toContain('Sheet "invented-4-9", front: the set questions are not in the order of the rows, from easy to hard.');

  const [stored] = printed.sheets;
  const exactId = "l5-t04-s09";
  const authored = swap(stored.front.setQuestions as NonNullable<SnapshotSheet["front"]["setQuestions"]>, 1, 4);
  const exact = {
    ...printed,
    sheets: [{ ...stored, id: exactId, front: { ...stored.front, setQuestions: authored } }],
    topics: printed.topics.map(topic => ({ ...topic, sheets: [exactId] })),
  };
  const exactBank = bankOf(exact);
  expect(setQuestionProblems(exactBank)).toEqual([]);
  const exactSheet = exactBank.sheets.get(exactId)!;
  const saved = setItems(exactSheet, 1)!;
  const other = { ...exactSheet, id: sheet.id };
  expect(setOrder(other, saved, true).filter(item => item.side === "front").map(storedQuestion))
    .not.toEqual(authored.map(({ question }) => question));
  expect(setOrder(exactSheet, saved, true).filter(item => item.side === "back"))
    .toEqual(setOrder(other, saved, true).filter(item => item.side === "back").map(item => ({ ...item, id: item.id.replace(sheet.id, exactId) })));
  const exactPlan = planned(exact, { ...bookOf([exactId]), pageLayout: "level-5-compact" });
  const frontItems = exactPlan.items.filter(item => item.side === "front");
  expect(frontItems.map(storedQuestion)).toEqual(authored.map(({ question }) => question));
  expect(frontItems.slice(2, 4).map(({ number, shape }) => [number, shape])).toEqual([[3, "frac.rewrite"], [4, "frac.add-both-guided"]]);
});

describe("what a child sees as the same question", () => {
  const keys = (shape: string, question: unknown) => visibleQuestionKeys(SHAPES.get(shape)!.face(question as never), shape, question);
  it("ignores the format of a division and the order of a sum or a product", () => {
    expect(visibleQuestionKeys({ kind: "bracket", inside: "84", outside: "7" } as never, "div.mental-bracket", {}))
      .toEqual(visibleQuestionKeys({ kind: "equation", tokens: [{ text: "84" }, { text: "÷" }, { text: "7" }, { text: "=" }, { blank: "answer" }] } as never, "div.fact", {}));
    const line = (expression: string) => visibleQuestionKeys(expressionFace(expression), "any", {});
    expect(line("1/2 + 1/3")).toEqual(line("1/3 + 1/2"));
    expect(line("2 × 3 × 4")).toEqual(line("4 × 2 × 3"));
    expect(line("3/4 - 1/2")).toEqual(line("3/4 − 1/2"));
    expect(line("3/4 − 1/2")).not.toEqual(line("1/2 − 3/4"));
    expect(line("6 ÷ 2")).not.toEqual(line("2 ÷ 6"));
    expect(line("11/2 + 1")).not.toEqual(line("1 1/2 + 1"));
    expect(visibleQuestionKeys(expressionFace("6/8"), "frac.reduce", {})).toEqual(visibleQuestionKeys(expressionFace("6/8"), "frac.to-mixed", {}));
  });
  it("uses the same visible arithmetic key for a three-addend story and equation", () => {
    const shape = "story";
    const face = { kind: "story" as const, tokens: [wordToken("Add these amounts.")], blank: "answer", unit: "m" };
    const question = { solver: { fractionSum: ["1/2", "1/3", "1/4"] }, slots: [], unit: "m" };
    const storyKeys = visibleQuestionKeys(face, shape, question);
    expect(storyKeys).toContain("Add these amounts.");
    expect(storyKeys).toEqual(expect.arrayContaining(visibleQuestionKeys(expressionFace("1/4 + 1/2 + 1/3"), "frac.expression", {})));
    expect(storyKeys).toHaveLength(3);
  });

  it("reads the question of a Solution", () => {
    const { question } = SHAPES.get("lcm.pair")!.generate({ numbers: { min: 6, max: 8 }, form: "any" } as never, "one");
    const [key] = keys("lcm.pair", question);
    expect(visibleSolutionKeys(`${key.replace(",", ", ")} = 24`, "lcm.pair")).toEqual([key]);
    expect(visibleSolutionKeys("2/3 = 8/12", "frac.rewrite")).toEqual(["2/3=□/12"]);
  });
});

describe("a set word problem", () => {
  const IDS = ["equal-groups-1", "story-problems-1"];
  const everywhere = structuredClone(stories) as unknown as Raw;
  const local = new Set((stories.questions as { id: string; regions?: unknown }[]).filter(question => question.regions).map(({ id }) => id));
  for (const sheet of everywhere.sheets) for (const side of SIDES) for (const row of sheet[side].rows as { shape: string; items: number; limits: { questions: string[] } }[]) {
    if (row.shape !== "story") continue;
    row.limits.questions = row.limits.questions.filter(id => !local.has(id));
    row.items = Math.min(row.items, row.limits.questions.length);
  }
  const level = withSets(everywhere, IDS);

  it("keeps its problem, wording and numbers in every region, and fills in the words of the region", () => {
    const [ca, us] = ["CA", "US"].map(region => planned(level, bookOf(IDS, { region })).items.filter(item => item.shape === "story"));
    expect(ca.length).toBeGreaterThan(3);
    expect(us.map(storedQuestion)).toEqual(ca.map(storedQuestion));
    expect(us).not.toEqual(ca);
    const seen = ca.map(item => storedQuestion(item) as { question: string; phrasing: string });
    const history = { childId: "maya", books: [], lastAttempts: [], seenPhrasings: seen.map(({ question, phrasing }) => ({ question, phrasing })) };
    expect(asked(planned(level, bookOf(IDS, { region: "CA", attempt: 2, history })).items.filter(item => item.shape === "story"))).toEqual(asked(ca));
  });

  it("compares ordered stored stories after rebuilding slots in phrasing order", () => {
    const reversed = structuredClone(level);
    const entries = (raw: Raw) => SIDES.flatMap(side => raw.sheets[1][side].setQuestions as
      { rowId: string; question: { slots: unknown[] } }[]);
    const withSlots = entries(reversed).find(({ question }) => question.slots.length > 1);
    if (!withSlots) throw new Error("expected a story with two slots");
    withSlots.question.slots.reverse();
    const before = planned(level, bookOf(IDS, { region: "CA" }));
    const after = planned(reversed, bookOf(IDS, { region: "CA" }));
    expect(asked(after.items)).toEqual(asked(before.items));
    expect(repeatsOf(after)).toEqual([]);
  });

  it("is refused when a region does not have it, or with the words of one region", () => {
    const set = (raw: Raw) => raw.sheets[1].front.setQuestions as { rowId: string; question: Record<string, unknown> }[];
    const filled = structuredClone(level);
    set(filled)[0].question.region = "CA";
    expect(validateSnapshot(filled).ok).toBe(false);

    const raw = structuredClone(stories) as unknown as Raw;
    const sheet = bindSheet(bankOf(raw).sheets.get("story-problems-1")!, bankOf(raw).stories!, { region: "CA", interest: "default" });
    const drawn = Array.from({ length: 60 }, (_, i) => sheetItems(sheet, `child-${i}`, 1)).find(items => items.some(item => local.has((item.question as { question: string }).question)))!;
    for (const side of SIDES) raw.sheets[2][side].setQuestions = drawn.filter(item => item.side === side).map(item => ({ rowId: item.rowId, question: storedQuestion(item) }));
    expect(validateSnapshot(raw)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("is not a question of the row")]) });
  });
});

describe("approved Level 5 set-question repeats", () => {
  type Sum = [string, string];
  const addition = (sums: Sum[], id = "front-sums") => ({
    template: "fractions-1x8", instruction: "Add and simplify.", rowOrder: "authored",
    rows: [{ id, shape: "frac.add", items: sums.length, limits: {
      left: "fraction", right: "fraction", bottom: { min: 2, max: 20 }, common: { min: 2, max: 36 },
      whole: { min: 1, max: 4 }, relation: "any", regroup: "any", reduction: "any", pairs: "any",
    } }],
    setQuestions: sums.map(sum => ({ rowId: id, question: { operands: sum.map(value => {
      const [top, bottom] = value.split("/").map(Number);
      return { whole: 0, top, bottom };
    }) } })),
  });

  function fixture({ pair = ["1/8", "5/6"] as Sum, moved = false, third = false } = {}) {
    const original = levelFiveStoriesSnapshot({ codes: ["5-3"] });
    const sample = original.questions[0];
    const question = { ...sample, solver: { fractionSum: pair }, phrasings: ["Join", "Combine"].map((verb, i) => ({
      id: `way-${i + 1}`, tokens: [
        { word: verb }, { math: pair[0] }, { word: "m" }, { word: "and" }, { math: pair[1] },
        { word: "m" }, { word: "of" }, { word: "string." }, { word: "How" }, { word: "long" }, { word: "is" }, { word: "it?" },
      ],
    })) };
    const front = addition([["1/3", "1/4"], ["1/4", "1/5"], pair]);
    if (moved) front.setQuestions = swap(front.setQuestions, 1, 2);
    const sheets = [
      { id: "l5-t04-s08", firstPage: 75, front, back: addition([["1/6", "5/8"]], "back-sums") },
      { id: "l5-t06-s05", firstPage: 109, front: addition([["1/4", "5/14"]]), back: addition([
        ["1/6", "7/15"], ["5/6", "7/15"], ["5/6", "7/10"], ["1/10", "11/15"], ["1/6", "7/8"], ["1/8", "7/12"], ["3/7", "9/14"],
      ], "back-sums") },
      { id: "l5-t06-s10", firstPage: 119, front: {
        template: "fraction-stories-1x3", instruction: "Read the story.", rowOrder: "authored",
        rows: [{ id: "story", shape: "story", items: 1, limits: { questions: [question.id] } }],
        setQuestions: [{ rowId: "story", question: { question: question.id, phrasing: "way-1", slots: [] } }],
      }, back: addition([["1/6", "11/15"]], "back-sums") },
      { id: "l5-t19-s02", firstPage: 363, front: addition([["1/5", "1/10"]]),
        back: addition([["1/10", "3/5"], ["1/3", "1/5"], ["3/7", "9/14"]], "back-sums") },
      ...(third ? [{ id: "l5-t20-s04", firstPage: 387, front: addition([pair]), back: addition([["1/2", "1/9"]], "back-sums") }] : []),
    ];
    const topics: [number, number[]][] = [[4, [0]], [6, [1, 2]], [19, [3]]];
    if (third) topics.push([20, [4]]);
    return {
      ...original, level: { id: "level-5", name: "5", contentRules: "source-content-v1" }, questions: [question], sheets,
      topics: topics.map(([number, indexes]) => ({ id: `topic-${number}`, code: `5-${number}`, title: "Practice", sheets: indexes.map(i => sheets[i].id) })),
    };
  }

  const plan = (raw: Raw) =>
    planBook({ snapshot: raw, book: bookOf(raw.sheets.map(({ id }) => id), { region: "CA" }) });

  it("accepts the exact story-equation and equation-equation pairs through freeze and book checks", () => {
    const raw = fixture();
    expect(setQuestionProblems(bankOf(raw))).toEqual([]);
    const printed = plan(raw);
    if (!printed.ok) throw new Error(printed.problems.join("\n"));
    expect(repeatsOf(printed)).toEqual([]);
  });

  it.each([
    ["a changed story and equation sum", { pair: ["1/12", "5/8"] as Sum }],
    ["an equation moved to a different slot", { moved: true }],
    ["a third occurrence of an approved sum", { third: true }],
  ] as const)("rejects %s through freeze and book planning", (_, options) => {
    const raw = fixture(options);
    expect(setQuestionProblems(bankOf(raw))).toContainEqual(expect.stringContaining("asks the same question as"));
    expect(plan(raw)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("repeats an exercise in this book")]) });
  });

  it("does not extend an approved pair to a worked Solution", () => {
    const raw = fixture();
    const [sheet, ...rest] = raw.sheets;
    const withSolution = { ...raw, sheets: [{ ...sheet, front: {
      ...sheet.front, template: "example-book-fractions-1x8",
      authoredExample: { equation: "1/8 + 5/6 = 23/24", explanation: "Use a common denominator. Add the numerators." },
    } }, ...rest] };
    expect(setQuestionProblems(bankOf(withSolution))).toContain(
      'Sheet "l5-t06-s10", front, question 1 asks the same question as Sheet "l5-t04-s08", front, Solution (1/8+5/6).',
    );
    expect(plan(withSolution)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("repeats an exercise in this book")]) });
  });

  it.each([
    ["11/16+3/8", "l5-t14-s10", 2, "l5-t09-s06", "front"],
    ["1/8+15/16", "l5-t20-s10", 1, "l5-t09-s07", "back"],
  ] as const)("binds the Trial9 story repeat %s to its exact slots and kinds", (key, storyId, storyNumber, equationId, side) => {
    const raw = fixture();
    const plannedBook = plan(raw);
    if (!plannedBook.ok) throw new Error(plannedBook.problems.join("\n"));
    const story = plannedBook.items.find(item => item.face.kind === "story")!;
    const equation = plannedBook.items.find(item => item.shape === "frac.add")!;
    const matchedStory = { ...story, sheetId: storyId, number: storyNumber, question: { solver: { fractionSum: key.split("+") } } };
    const matchedEquation = { ...equation, sheetId: equationId, side, number: 2, face: expressionFace(key) };
    const level = plannedBook.source.snapshot.level;
    expect(allowsSetQuestionRepeat(level, key, matchedStory, [matchedEquation])).toBe(true);
    expect(allowsSetQuestionRepeat(level, key, matchedEquation, [matchedStory])).toBe(true);
    expect(allowsSetQuestionRepeat({ ...level, id: "another-level" }, key, matchedStory, [matchedEquation])).toBe(false);
    expect(allowsSetQuestionRepeat({ ...level, name: "6" }, key, matchedStory, [matchedEquation])).toBe(false);
    expect(allowsSetQuestionRepeat(level, key, matchedStory, [{ ...matchedEquation, number: 3 }])).toBe(false);
    expect(allowsSetQuestionRepeat(level, key, matchedStory, [matchedEquation, equation])).toBe(false);
    expect(allowsSetQuestionRepeat(level, key, matchedStory, [undefined])).toBe(false);
  });
});

it("leaves the level test to draw its own questions", () => {
  const made = testBookletSnapshot(withSets(inventedNewRulesLevelFive() as unknown as Raw, ["invented-2-1", "invented-2-2"]), { pages: 2, itemsPerTopic: 8 });
  if (!made.ok) throw new Error(made.problems.join("\n"));
  expect(JSON.stringify(made.snapshot)).not.toContain("setQuestions");
  const ids = made.sheetIds;
  expect(asked(planned(made.snapshot, bookOf(ids, { child: "maya" })).items)).not.toEqual(asked(planned(made.snapshot, bookOf(ids, { child: "maya", attempt: 2 })).items));
});
