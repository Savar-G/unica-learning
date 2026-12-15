import { describe, expect, it, vi } from "vitest";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { workedSteps, type Operation, type OperationPackage } from "@/lib/question-package";
import { createSession, type Session } from "./session";
import { gradeStepEntry, readStepEntryRequest, readStepEntryTarget, readStepEntryValue, sameStepEntryTarget, sendStepEntry, STEP_ENTRY_RPC, stepEntryCells, stepEntryExpected, stepEntryLabel, stepEntryLength, type StepEntryTarget } from "./step-entry";
import { childStepEntryCheck, childStepEntryTarget } from "./step-entry-turns";

const add = SAMPLE_PACKAGES["add-27-39"] as OperationPackage;
const like = (operation: Operation, value: OperationPackage["answer"]["value"]): OperationPackage =>
  ({ ...add, operation, steps: workedSteps(operation), answer: { value, accepted: [], unit: null } });
const divide = like({ kind: "divide", operands: [652, 4] }, { type: "number", value: 163 });
const simplify = like({ kind: "fraction-simplify", operands: [{ type: "fraction", numerator: 6, denominator: 8 }] }, { type: "fraction", numerator: 3, denominator: 4 });

const target: StepEntryTarget = {
  lessonId: "call-1:entry", turnId: "call-1:entry:1", boardRevision: 2, objectId: "question",
  cell: { kind: "carry", place: "tens" }, batchId: "call-1-b2",
};

describe("step entry target", () => {
  it("reads a well formed target and refuses anything else", () => {
    expect(readStepEntryTarget(JSON.parse(JSON.stringify(target)))).toEqual(target);
    expect(readStepEntryTarget({ ...target, cell: { kind: "quotient", place: "hundreds" } })?.cell).toEqual({ kind: "quotient", place: "hundreds" });
    expect(readStepEntryTarget({ ...target, cell: { kind: "fraction", part: "denominator" } })?.cell).toEqual({ kind: "fraction", part: "denominator" });
    for (const bad of [
      null, [], "x", { ...target, boardRevision: 0 }, { ...target, boardRevision: 1.5 }, { ...target, lessonId: "" },
      { ...target, batchId: "b".repeat(161) }, { ...target, objectId: 3 }, { ...target, cell: { kind: "carry", place: "tenths" } },
      { ...target, cell: { kind: "carry", place: "tens", value: "1" } }, { ...target, cell: { kind: "fraction", part: "bar" } },
      { ...target, cell: { kind: "ink" } },
    ]) expect(readStepEntryTarget(bad)).toBeNull();
  });

  it("matches only the same lesson, turn, board, object, batch and cell", () => {
    expect(sameStepEntryTarget(target, { ...target })).toBe(true);
    expect(sameStepEntryTarget(undefined, target)).toBe(false);
    expect(sameStepEntryTarget(target, { ...target, boardRevision: 3 })).toBe(false);
    expect(sameStepEntryTarget(target, { ...target, cell: { kind: "carry", place: "hundreds" } })).toBe(false);
    expect(sameStepEntryTarget(target, { ...target, cell: { kind: "quotient", place: "tens" } })).toBe(false);
  });

  it("reads a bounded RPC payload", () => {
    expect(readStepEntryRequest(JSON.stringify({ target, value: "1" }))).toEqual({ target, value: "1" });
    expect(readStepEntryRequest("{")).toBeNull();
    expect(readStepEntryRequest(JSON.stringify({ target, value: 1 }))).toBeNull();
    expect(readStepEntryRequest(JSON.stringify({ target, value: "1".repeat(17) }))).toBeNull();
    expect(readStepEntryRequest(JSON.stringify({ target: { ...target, cell: null }, value: "1" }))).toBeNull();
    expect(readStepEntryRequest(JSON.stringify({ target, value: "1", pad: "x".repeat(1000) }))).toBeNull();
  });
});

describe("step entry RPC", () => {
  it("sends the target and the raw entry, and reads back only a known verdict", async () => {
    const performRpc = vi.fn(async () => "different");
    expect(await sendStepEntry({ localParticipant: { performRpc } }, "maya", target, "4")).toBe("different");
    expect(performRpc).toHaveBeenCalledWith({ destinationIdentity: "maya", method: STEP_ENTRY_RPC, payload: JSON.stringify({ target, value: "4" }), responseTimeout: 5000 });
    performRpc.mockResolvedValueOnce("1");
    expect(await sendStepEntry({ localParticipant: { performRpc } }, "maya", target, "4")).toBeNull();
    performRpc.mockRejectedValueOnce(Error("timeout"));
    expect(await sendStepEntry({ localParticipant: { performRpc } }, "maya", target, "4")).toBeNull();
  });
});

describe("step entry value", () => {
  it("takes digits only, within the cell's length", () => {
    const carry = { kind: "carry", place: "tens" } as const;
    const digit = { kind: "quotient", place: "tens" } as const;
    const part = { kind: "fraction", part: "numerator" } as const;
    expect([stepEntryLength(carry), stepEntryLength(digit), stepEntryLength(part)]).toEqual([2, 1, 4]);
    expect(readStepEntryValue(" 1 ", carry)).toBe(1);
    expect(readStepEntryValue("01", carry)).toBe(1);
    expect(readStepEntryValue("12", digit)).toBeNull();
    expect(readStepEntryValue("1234", part)).toBe(1234);
    for (const bad of ["", " ", "-1", "1.0", "1e1", "one", "１", "0x1", "12345", 1, null]) expect(readStepEntryValue(bad, part)).toBeNull();
  });
});

describe("step entry grading", () => {
  it("knows the carry into a column of a column addition, and no other carry", () => {
    expect(stepEntryExpected(add, { kind: "carry", place: "tens" })).toBe(1);
    expect(stepEntryExpected(add, { kind: "carry", place: "ones" })).toBeNull();
    expect(stepEntryExpected(add, { kind: "carry", place: "hundreds" })).toBeNull();
    expect(stepEntryExpected(divide, { kind: "carry", place: "tens" })).toBeNull();
  });

  it("knows each written quotient digit of a long division", () => {
    expect(["hundreds", "tens", "ones"].map((place) => stepEntryExpected(divide, { kind: "quotient", place: place as "ones" }))).toEqual([1, 6, 3]);
    expect(stepEntryExpected(divide, { kind: "quotient", place: "thousands" })).toBeNull();
    // A 0 on the left of the quotient is not written, so it is not a cell.
    const leading = like({ kind: "divide", operands: [52, 4] }, { type: "number", value: 13 });
    expect(stepEntryCells(leading)).toEqual([{ kind: "quotient", place: "tens" }, { kind: "quotient", place: "ones" }]);
  });

  it("knows the parts of the simplest fraction", () => {
    expect(stepEntryCells(simplify)).toEqual([{ kind: "fraction", part: "numerator" }, { kind: "fraction", part: "denominator" }]);
    expect(stepEntryExpected(SAMPLE_PACKAGES["add-fractions-3-4-1-8"] as OperationPackage, { kind: "fraction", part: "numerator" })).toBeNull();
    expect(stepEntryCells(SAMPLE_PACKAGES["subtract-52-28"] as OperationPackage)).toEqual([]);
  });

  it("grades an entry as right, another number or unreadable", () => {
    expect(gradeStepEntry(add, { kind: "carry", place: "tens" }, "1")).toBe("correct");
    expect(gradeStepEntry(add, { kind: "carry", place: "tens" }, "2")).toBe("different");
    expect(gradeStepEntry(add, { kind: "carry", place: "tens" }, "x")).toBe("unreadable");
    expect(gradeStepEntry(divide, { kind: "quotient", place: "tens" }, "6")).toBe("correct");
    expect(gradeStepEntry(divide, { kind: "quotient", place: "tens" }, "16")).toBe("unreadable");
    expect(gradeStepEntry(simplify, { kind: "fraction", part: "numerator" }, "3")).toBe("correct");
    expect(gradeStepEntry(simplify, { kind: "fraction", part: "denominator" }, "8")).toBe("different");
    expect(gradeStepEntry(add, { kind: "carry", place: "ones" }, "0")).toBeNull();
  });

  it("never names the value in a verdict or a label (D-326)", () => {
    const said = [
      gradeStepEntry(divide, { kind: "quotient", place: "tens" }, "5"), gradeStepEntry(divide, { kind: "quotient", place: "tens" }, "?"),
      ...stepEntryCells(divide).map(stepEntryLabel), ...stepEntryCells(simplify).map(stepEntryLabel),
    ].join(" ");
    expect(said).not.toMatch(/\d/);
  });
});

describe("step entry offer", () => {
  const teaching = (offered?: StepEntryTarget): Session => {
    const s = createSession({ callId: "call-1", package: add, grade: 3, random: 1 });
    return { ...s, state: "TRY_TARGET", expect: "child", batches: 2, ...(offered ? { stepEntry: { offered } } : {}) };
  };

  it("is off for every session no plan offered a cell in", () => {
    expect(createSession({ callId: "call-1", package: add, grade: 3, random: 1 }).stepEntry).toBeUndefined();
    expect(childStepEntryTarget(teaching())).toBeUndefined();
    expect(childStepEntryCheck(teaching(), target, "1")).toBe("stale");
  });

  it("checks an entry only against the cell offered on the board shown now", () => {
    const s = teaching(target);
    expect(childStepEntryTarget(s)).toEqual(target);
    expect(childStepEntryCheck(s, target, "1")).toBe("correct");
    expect(childStepEntryCheck(s, target, "7")).toBe("different");
    expect(childStepEntryCheck(s, { ...target, batchId: "call-1-b1" }, "1")).toBe("stale");
    expect(childStepEntryCheck({ ...s, batches: 3 }, target, "1")).toBe("stale");
    expect(childStepEntryCheck({ ...s, expect: "maya" }, target, "1")).toBe("stale");
    expect(childStepEntryCheck({ ...s, solved: "child" }, target, "1")).toBe("stale");
    expect(childStepEntryCheck({ ...s, noBoard: true }, target, "1")).toBe("stale");
    expect(childStepEntryCheck(teaching({ ...target, cell: { kind: "carry", place: "ones" } }), { ...target, cell: { kind: "carry", place: "ones" } }, "0")).toBe("stale");
  });
});
