import { describe, expect, it } from "vitest";
import { applyBatch, boardTargets, createScene, type Scene } from "@/lib/board";
import { v2BoardFrame, v2BoardPlan, v2BoardSafeSteps, type V2BoardPlan } from "@/lib/maya-v2-board";
import { workedSteps, type Operation, type OperationPackage } from "@/lib/question-package";
import { addColumn } from "@/lib/workbook-v2/shapes/add-column";
import { divisionSteps } from "@/lib/workbook-v2/shapes/division";
import { mulColumn } from "@/lib/workbook-v2/shapes/mul-column";
import { subColumn } from "@/lib/workbook-v2/shapes/sub-column";
import type { Step } from "@/lib/workbook-v2/contract";
import type { TiedDrawing } from "./board-ties";
import { missingWork } from "./missing-number";
import { tutorKindOf } from "./tutor-kinds";
import { v2BoardOf, v2Derive, v2Final, v2Key, v2KeyTarget, v2Shown, v2StepCommands } from "./v2-board-batches";

const one = [{ name: "answer" }];
const two = [{ name: "quotient" }, { name: "remainder" }];
const op = (kind: "add" | "subtract" | "multiply" | "divide", a: number, b: number) => ({ kind, operands: [a, b] }) as Operation;
const planOf = (steps: Step[], operation: Operation, parts = one): V2BoardPlan => v2BoardPlan({ workedSteps: steps, parts }, operation)!;
const num = (value: number) => ({ type: "number" as const, value });
const KINDS = { "+": "add", "-": "subtract", "×": "multiply" } as const;
const SIGNS = { add: "+", subtract: "-", multiply: "×", divide: "÷" } as const;
/** A printed question as the session teaches it, with its own worked steps. */
function questionOf(operation: Operation): OperationPackage {
  const [a, b] = operation.operands as [number, number];
  const value = operation.kind === "add" ? a + b : operation.kind === "subtract" ? a - b : operation.kind === "multiply" ? a * b : Math.floor(a / b);
  const easier = { kind: operation.kind, operands: operation.kind === "divide" ? [8, 2] : [2, 1] } as Operation;
  return {
    id: `q-${a}-${b}`, ref: { source: "workbook", workbookId: "test", page: 1, question: 1 }, templateId: null, level: 9, difficulty: 2,
    text: `${a} ${SIGNS[operation.kind as keyof typeof SIGNS]} ${b} = ?`, skill: { standard: "4.8", skills: ["4.8-test"] },
    answer: { value: num(value), accepted: [], unit: null }, operation, steps: workedSteps(operation), wrongAnswers: [{ value: num(value + 1), cause: "careless", description: "One more.", step: null }],
    easierExample: { text: "easier", operation: easier, answer: num(2), steps: workedSteps(easier) },
  } as OperationPackage;
}
/** The question as #1564 gives it: its package with the brief and its board plan. */
function pkgOf(board: V2BoardPlan | null, base?: OperationPackage) {
  const L = board?.layout;
  const operation = !L ? op("add", 1, 1) : L.kind === "column" ? op(KINDS[L.op], Number(L.top), Number(L.bottom)) : op("divide", Number(L.dividend), Number(L.divisor));
  return { ...(base ?? questionOf(operation)), method: { version: 1, steps: [], examples: [], item: { itemId: "i1" }, board } };
}

const add = (a: number, b: number) => planOf(addColumn.steps({ a, b }), op("add", a, b));
const sub = (a: number, b: number) => planOf(subColumn.steps({ a, b }), op("subtract", a, b));
const mul = (a: number, b: number) => planOf(mulColumn.steps({ a, b }), op("multiply", a, b));
const div = (a: number, b: number) => planOf(divisionSteps({ dividend: a, divisor: b, form: "bracket", parts: 2 }, `${Math.floor(a / b)} R ${a % b}`), op("divide", a, b), two);

let tx = 0;
function apply(scene: Scene, commands: readonly unknown[]): Scene {
  const r = applyBatch(scene, { transactionId: `t${++tx}`, commands });
  if (!r.ok) throw new Error(`refused ${r.refusal.code}: ${r.refusal.reason} (${JSON.stringify(commands[r.refusal.index])})`);
  return r.scene;
}
/** The board as the call starts it: the opening's columns, or the division kind's bracket. */
function start(plan: V2BoardPlan): Scene {
  const L = plan.layout;
  const create = L.kind === "column"
    ? { op: "columns", id: "question", operation: { "+": "add", "-": "subtract", "×": "multiply" }[L.op], operands: [{ id: "top", value: L.top }, { id: "bottom", value: L.bottom }], place: { region: "main" } }
    : { op: "division", id: "tutor-division", dividend: L.dividend, divisor: L.divisor, place: { region: "main" } };
  return apply(createScene(), [create]);
}
const value = (scene: Scene, objectId: string, rowId: string) => boardTargets(scene).find((t) => t.target.objectId === objectId && t.target.part === "row" && t.target.rowId === rowId)?.value ?? null;

describe("v2 board steps on the board core", () => {
  const cases: [string, V2BoardPlan, string, string][] = [
    ["386 + 247", add(386, 247), "question", "answer"],
    ["4999 + 1", add(4999, 1), "question", "answer"],
    ["523 − 187", sub(523, 187), "question", "answer"],
    ["300 − 128 (across zeros)", sub(300, 128), "question", "answer"],
    ["5023 − 1748", sub(5023, 1748), "question", "answer"],
    ["47 × 6", mul(47, 6), "question", "answer"],
    ["4096 × 9", mul(4096, 9), "question", "answer"],
    ["157 ÷ 4", div(157, 4), "tutor-division", "quotient"],
    ["936 ÷ 4", div(936, 4), "tutor-division", "quotient"],
    ["8765 ÷ 7", div(8765, 7), "tutor-division", "quotient"],
  ];
  it.each(cases)("%s: every step is drawn 1:1, in order, and the core accepts each one", (_, plan, objectId, rowId) => {
    // A division with a remainder has no tutor kind to draw for (the multiply kind's bracket takes exact quotients).
    const L = plan.layout;
    expect(v2BoardOf(pkgOf(plan))).toBe(L.kind === "bracket" && Number(L.dividend) % Number(L.divisor) !== 0 ? null : plan);
    let scene = start(plan);
    plan.steps.forEach((_, k) => {
      const commands = v2StepCommands(plan, k);
      if (commands.length) scene = apply(scene, commands);
    });
    const answer = plan.layout.kind === "column"
      ? String(plan.layout.op === "+" ? Number(plan.layout.top) + Number(plan.layout.bottom) : plan.layout.op === "-" ? Number(plan.layout.top) - Number(plan.layout.bottom) : Number(plan.layout.top) * Number(plan.layout.bottom))
      : String(Math.floor(Number(plan.layout.dividend) / Number(plan.layout.divisor)));
    expect(value(scene, objectId, rowId)).toBe(answer);
  });

  it("leaves the drawing to any kind that does not draw on the plan's objects: a trial factor, other numbers", () => {
    const missing = missingWork({ sign: "×", known: 244, unknownFirst: false, total: 1464 })!;
    const trial = { ...questionOf(missing.operation), text: "244 × ? = 1464", operationSource: "maya-teaching", steps: missing.steps } as OperationPackage;
    expect(tutorKindOf(trial)?.drawings(trial).map((d) => d.id)).toContain("try");
    expect(v2BoardOf(pkgOf(div(1464, 244), trial))).toBeNull();
    expect(v2BoardOf(pkgOf(div(936, 4)))).not.toBeNull();
    expect(v2BoardOf({ ...pkgOf(add(386, 247)), operation: op("add", 386, 248) })).toBeNull();
  });

  it("leaves plans the core cannot draw 1:1 to the kind: a 0 in the quotient, a multi-digit multiplier, no plan", () => {
    expect(v2BoardOf(pkgOf(div(81, 4)))).toBeNull();
    expect(v2BoardOf(pkgOf(div(618, 3)))).toBeNull();
    expect(v2BoardOf(pkgOf(null))).toBeNull();
    expect(v2BoardOf({ text: "47 × 6" })).toBeNull();
    const long = mul(47, 6);
    expect(v2BoardOf(pkgOf({ ...long, layout: { ...long.layout, bottom: "16" } as V2BoardPlan["layout"] }))).toBeNull();
  });
});

describe("the kind's keys as plan steps", () => {
  it("columns: an answer digit reaches its step, a trade the step with its carry or cross-out", () => {
    const p = add(386, 247);
    expect(v2KeyTarget(p, "digit:ones")).toBe(1);
    expect(v2KeyTarget(p, "trade:ones")).toBe(1);
    expect(v2KeyTarget(p, "digit:tens")).toBe(2);
    expect(v2KeyTarget(p, "note:6 + 7 = 13")).toBeNull();
    const s = sub(523, 187);
    const borrow = v2KeyTarget(s, "trade:ones")!;
    expect(s.steps[borrow - 1].some((c) => c.mark === "cross-out" && c.place === 1)).toBe(true);
    expect(v2KeyTarget(s, "digit:ones")).toBe(borrow + 1);
  });

  it("division: the core's step n reaches what is left of the workbook's step n", () => {
    const p = div(936, 4);
    const t1 = v2KeyTarget(p, "step:1")!;
    expect(p.steps[t1 - 1].some((c) => c.mark === "rest")).toBe(true);
    expect(v2KeyTarget(p, "step:2")).toBeGreaterThan(t1);
    expect(v2KeyTarget(p, "division")).toBeNull();
  });
});

describe("v2Derive: speech cues draw the plan's steps", () => {
  const noteId = (k: number, i: number) => `tutor-note-${k + 1}-${i}`;
  const tie = (sentence: number, keys: string[], commands: Record<string, unknown>[] = [{ op: "put" }], after: number[] = []): TiedDrawing => ({ sentence, keys, commands, after });
  const reads = (drawings: TiedDrawing[]) => drawings.map((d) => ({ sentence: d.sentence, clause: `s${d.sentence}`, drew: true }));
  const derived = (drawings: TiedDrawing[]) => () => ({ drawings, reads: reads(drawings) });
  const p = add(386, 247);
  const pkg = pkgOf(p);
  const kindKeys = ["digit:ones", "trade:ones", "digit:tens", "trade:tens", "digit:hundreds"];

  it("each cue sentence draws the steps up to its own, in sentence order, never the frame that completes the answer", () => {
    const r = v2Derive(pkg, kindKeys, [], [], 0, false, noteId, derived([tie(0, ["digit:ones", "trade:ones"]), tie(1, ["digit:tens", "trade:tens"]), tie(2, ["digit:hundreds"])]));
    expect(v2BoardSafeSteps(p)).toBe(2);
    expect(r.drawings.map((d) => d.sentence)).toEqual([0, 1]);
    expect(r.drawings[0].commands).toEqual(v2StepCommands(p, 0));
    expect(r.drawings[0].keys).toEqual(["digit:ones", "trade:ones", v2Key(1)]);
    expect(r.drawings[1].commands).toEqual(v2StepCommands(p, 1));
    expect(v2BoardFrame(p, v2Shown(r.drawings.flatMap((d) => d.keys)))).not.toBeNull();
    expect(r.reads.find((x) => x.sentence === 2)).toMatchObject({ drew: false, reason: "unsafe" });
  });

  it("once solved, the last frame draws", () => {
    const r = v2Derive(pkg, kindKeys, ["digit:ones", "trade:ones", v2Key(1), "digit:tens", "trade:tens", v2Key(2)], [], 0, true, noteId, derived([tie(0, ["digit:hundreds"])]));
    expect(r.drawings[0].commands).toEqual(v2StepCommands(p, 2));
  });

  it("the kind reads against what the plan shows, and a sentence about a shown step draws nothing", () => {
    let seen: string[][] = [];
    const r = v2Derive(pkg, kindKeys, [v2Key(1)], [v2Key(1)], 0, false, noteId, (drawn, sent) => {
      seen = [drawn, sent];
      return { drawings: [tie(0, ["trade:ones"]), tie(1, ["digit:tens"])], reads: reads([tie(0, []), tie(1, [])]) };
    });
    expect(seen[0]).toEqual(expect.arrayContaining([v2Key(1), "digit:ones", "trade:ones"]));
    expect(seen[1]).toEqual(expect.arrayContaining(["digit:ones", "trade:ones"]));
    expect(r.drawings).toHaveLength(1);
    expect(r.drawings[0]).toMatchObject({ sentence: 1, keys: ["digit:tens", v2Key(2)] });
    expect(r.reads[0]).toMatchObject({ drew: false, reason: "repeat" });
  });

  it("keeps the kind's notes, renumbered with `after`, and leaves fixed (streamed) drawings as they were", () => {
    const fixed = tie(0, ["digit:ones", v2Key(1)], [{ op: "put", value: "3" }]);
    const note = { op: "write", id: "old", text: "8 + 4 = 12", place: { below: "question" } };
    const r = v2Derive(pkg, kindKeys, [], [], 1, false, noteId, derived([fixed, tie(1, ["trade:ones"]), tie(2, ["note:8 + 4 = 12", "digit:tens"], [note, { op: "put" }], [0, 1])]));
    expect(r.drawings[0]).toBe(fixed);
    expect(r.drawings).toHaveLength(2);
    expect(r.drawings[1].commands[0]).toMatchObject({ op: "write", id: "tutor-note-2-0" });
    expect(r.drawings[1].commands.slice(1)).toEqual(v2StepCommands(p, 1));
    expect(r.drawings[1].after).toEqual([0]);
  });

  it("any other package: the kind's reading, unchanged", () => {
    const drawings = [tie(0, ["digit:ones"])];
    const r = v2Derive({ text: "386 + 247" }, kindKeys, ["a"], [], 0, false, noteId, derived(drawings));
    expect(r.drawings).toBe(drawings);
  });
});

describe("v2Shown", () => {
  it("counts steps 1, 2... only while each is there: a skipped earlier batch is drawn again", () => {
    expect(v2Shown([v2Key(1), v2Key(2), "digit:ones"])).toBe(2);
    expect(v2Shown([v2Key(2), v2Key(3)])).toBe(0);
    expect(v2Shown([v2Key(1), v2Key(3)])).toBe(1);
    expect(v2Shown([])).toBe(0);
  });
});

describe("v2Final: the right answer stands", () => {
  it("draws every step not drawn yet, and the bracket when it is not on the board", () => {
    const p = div(936, 4);
    const final = v2Final(pkgOf(p), [])!;
    expect(final.commands[0]).toMatchObject({ op: "division", id: "tutor-division" });
    expect(final.keys.at(-1)).toBe(v2Key(p.steps.length));
    let scene = createScene();
    scene = apply(scene, final.commands);
    expect(value(scene, "tutor-division", "quotient")).toBe("234");
    expect(v2Final(pkgOf(p), final.keys)).toEqual({ commands: [], keys: [] });
    expect(v2Final({ text: "x" }, [])).toBeNull();
  });
});
