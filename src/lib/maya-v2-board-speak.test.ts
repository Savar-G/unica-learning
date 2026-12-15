import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { applyBatch, createScene, type Batch, type Scene } from "@/lib/board";
import { v2BoardPlan } from "@/lib/maya-v2-board";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { workedSteps, type Operation, type OperationPackage } from "@/lib/question-package";
import { addColumn } from "@/lib/workbook-v2/shapes/add-column";
import { mulColumn } from "@/lib/workbook-v2/shapes/mul-column";
import type { Step } from "@/lib/workbook-v2/contract";

// UNI-392 through the text session (tutor core, B2): a v2 question's board draws the workbook's steps on Maya's cue
// sentences, and when the right answer stands it draws only the plan's steps left, never a digit of the kind's that a
// two-digit last column of the plan already wrote (986 + 247: "12"; 47 × 6: "28"). Fake model and reviews, no network.

const num = (value: number) => ({ type: "number" as const, value });
const SIGN = { add: "+", multiply: "×" } as const;
function question(kind: "add" | "multiply", a: number, b: number, steps: Step[] | null): OperationPackage {
  const operation = { kind, operands: [a, b] } as Operation;
  const easier = { kind, operands: [2, 1] } as Operation;
  const value = kind === "add" ? a + b : a * b;
  const board = steps ? v2BoardPlan({ workedSteps: steps, parts: [{ name: "answer" }] }, operation) : null;
  return {
    id: `v2-${a}-${b}`, ref: { source: "workbook", workbookId: "test", page: 1, question: 1 }, templateId: null, level: 12, difficulty: 2,
    text: `${a} ${SIGN[kind]} ${b} = ?`, skill: kind === "add" ? { standard: "2.4", skills: ["2.4-add-within-100"] } : { standard: "4.8", skills: ["4.8-multiplication-facts"] },
    answer: { value: num(value), accepted: [], unit: null }, operation, steps: workedSteps(operation),
    wrongAnswers: [{ value: num(value + 1), cause: "careless", description: "One more.", step: null }],
    easierExample: { text: `2 ${SIGN[kind]} 1 = ?`, operation: easier, answer: num(kind === "add" ? 3 : 2), steps: workedSteps(easier) },
    ...(board ? { method: { version: 1, item: { itemId: "i", sheetId: "s", rowId: "r", attempt: 1, snapshotId: "n" }, topic: null, method: null, examples: [], steps: [], answer: { kind: "whole-number", parts: ["answer"], unit: null, rule: "" }, board } } : {}),
  } as OperationPackage;
}

/** Each Maya message in turn; the child's screen shows every batch (B1), as the desk reports it. */
async function call(pkg: OperationPackage, turns: [child: string, maya: string][]) {
  let now = Date.UTC(2026, 11, 8, 9);
  const model = conversationalFake({ answer: ((_: unknown, n: number) => reply(turns[Math.min(n, turns.length - 1)][1], "guide")) as never });
  const session = createTextSession({ callId: "v2-speak", package: pkg, model, clock: () => (now += 500), random: 3, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), tutor: true });
  const opened = await session.start();
  const board: Batch[] = [...opened.board];
  for (const [child] of turns) {
    const out = await session.child(child);
    board.push(...out.board);
    session.boardFates(out.board.map((b) => ({ batchId: b.transactionId, fate: "shown" as const })));
  }
  const trace = await session.finish({ reason: "child_stopped" });
  return { board, reads: trace.turns.flatMap((t) => (t.kind === "maya" ? t.attempts.flatMap((a) => a.boardReads ?? []) : [])) };
}

/** Applies every batch in order; the core refuses a digit written twice ("already_written"). */
function replay(board: readonly Batch[]): { scene: Scene; refused: string[] } {
  let scene = createScene();
  const refused: string[] = [];
  for (const b of board) {
    const r = applyBatch(scene, b);
    if (r.ok) scene = r.scene;
    else refused.push(`${b.transactionId}: ${r.refusal.code}`);
  }
  return { scene, refused };
}
const puts = (board: readonly Batch[]) => board.flatMap((b) => b.commands.filter((c) => (c as { op?: string }).op === "put").map((c) => JSON.stringify((c as { target: unknown }).target)));

const CASES = [
  {
    name: "47 × 6", kind: "multiply" as const, a: 47, b: 6, steps: mulColumn.steps({ a: 47, b: 6 }),
    turns: [["Help me with the ones.", "6 times 7 is 42. Write 2 in the ones. What is 6 times 4?"], ["282", "Yes, 47 times 6 is 282. Write 8 in the tens."]] as [string, string][],
  },
  {
    name: "986 + 247", kind: "add" as const, a: 986, b: 247, steps: addColumn.steps({ a: 986, b: 247 }),
    turns: [["Help me with the ones.", "6 plus 7 is 13. Write 3 in the ones. What is 8 plus 4 plus 1?"], ["13", "8 plus 4 plus 1 is 13. Write 3 in the tens. What is 9 plus 2 plus 1?"], ["1233", "Yes, 986 plus 247 is 1233. Write 2 in the hundreds."]] as [string, string][],
  },
];

describe("the solved answer on a v2 board", () => {
  it("47 × 6: the solved message's sentence draws the last column whole (\"28\"), and nothing after it", async () => {
    const { board, reads } = await call(question("multiply", 47, 6, CASES[0].steps), CASES[0].turns);
    expect(reads.at(-1)).toEqual({ sentence: 1, clause: "write 8 in the tens", drew: true });
    expect(board.at(-1)!.commands).toEqual([
      { op: "put", target: { objectId: "question", part: "cell", rowId: "answer", column: "tens" }, value: "8" },
      { op: "put", target: { objectId: "question", part: "cell", rowId: "answer", column: "hundreds" }, value: "2" },
    ]);
  });

  it.each(CASES)("$name: the plan's steps only, each cell written once", async ({ kind, a, b, steps, turns }) => {
    const { board, reads } = await call(question(kind, a, b, steps), turns);
    // The text adapter steps a message again with no drawing when the board refuses one of its batches: none here.
    expect(reads.filter((r) => r.reason === "no_draw")).toEqual([]);
    expect(board.flatMap((x) => x.commands).some((c) => String((c as { id?: string }).id ?? "").startsWith("v2-"))).toBe(true);
    expect(new Set(puts(board)).size).toBe(puts(board).length);
    expect(replay(board).refused).toEqual([]);
  });

  it.each(CASES)("$name without a v2 plan: the kind's own final digits, as before", async ({ kind, a, b, turns }) => {
    const { board } = await call(question(kind, a, b, null), turns);
    expect(board.flatMap((x) => x.commands).some((c) => String((c as { id?: string }).id ?? "").startsWith("v2-"))).toBe(false);
    expect(replay(board).refused).toEqual([]);
  });
});
