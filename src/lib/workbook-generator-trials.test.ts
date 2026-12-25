import { describe, expect, it } from "vitest";
import { curriculumFor } from "./workbook-curriculum";
import { guardedFitCheck } from "./workbook-fit";
import { CapacityProblem, prepareWorkbookCapacity, workbookCapacityPlan, type FitCheck, type FitResult, type GenerateInput } from "./workbook-generator";
import { planNextWorkbook } from "./workbook-placement";
import type { DraftPage } from "./workbook-render";

const book = { id: "00000000-0000-4000-8000-000000000728", childId: "00000000-0000-4000-8000-000000000001", number: 2, levels: [10], profileBuild: null };
const unprinted: FitResult = { ok: false, problems: [{ question: 5, reason: "question 5's content is not printed" }] };
const fullness: FitResult = { ok: false, problems: [{ question: null, kind: "fullness", reason: "The page leaves 70 px empty at the bottom; add a question, or spread the rows evenly." }] };

function input(): GenerateInput {
  const curriculum = curriculumFor("bc")!;
  const placed = planNextWorkbook({ curriculum, grade: 3, profile: null, number: 2, workbooks: [{ number: 1, levels: [10] }] });
  if (!placed.ok) throw new Error(placed.reason);
  const plan = workbookCapacityPlan(curriculum, placed.plan);
  return { workbookId: book.id, childId: book.childId, number: 2, profileBuild: null, curriculum, itemPolicy: "approved-v1", book: { child: "Alex" },
    plan: { ...plan, days: plan.days.filter(d => d.day === 1) } };
}

type Verdict = (page: DraftPage) => FitResult;
const layoutOnly: Verdict = (page) => (page.type === "practice" && page.questions.length < 9 ? fullness : { ok: true });

function check(verdicts: { trial: Verdict; inked: Verdict; full: Verdict }) {
  const calls = { trial: 0, inked: 0, full: 0, opened: 0, closed: 0, afterClose: 0 };
  const fit: FitCheck = {
    fits: async (page) => { calls.full++; return verdicts.full(page); },
    trials: () => {
      calls.opened++;
      return {
        fits: async (page) => { calls.trial++; calls.afterClose += calls.closed; return verdicts.trial(page); },
        fitsInked: async (page) => { calls.inked++; return verdicts.inked(page); },
        close: async () => { calls.closed++; },
      };
    },
  };
  return { fit, calls };
}

const today = (full: Verdict) => prepareWorkbookCapacity(input(), { fits: async (page) => full(page) });

describe("searching for a page layout with trial checks", () => {
  it("makes today's plan from trials alone, checks the ink of every kept page, and closes the trials", async () => {
    const { fit, calls } = check({ trial: layoutOnly, inked: layoutOnly, full: layoutOnly });
    const plan = await prepareWorkbookCapacity(input(), fit);
    expect(plan).toEqual(await today(layoutOnly));
    const pages = plan.days.flatMap(d => d.pages).length + (plan.extraPractice?.length ?? 0);
    expect(calls).toMatchObject({ inked: pages, full: 0, opened: 1, closed: 1, afterClose: 0 });
    expect(calls.trial).toBeGreaterThan(2 * pages);
  });

  it("asks today's full check, after the trials are closed, about a kept page whose quick ink check is unsure", async () => {
    const { fit, calls } = check({ trial: layoutOnly, inked: (page) => (page.type === "practice" ? unprinted : layoutOnly(page)), full: layoutOnly });
    const plan = await prepareWorkbookCapacity(input(), fit);
    expect(plan).toEqual(await today(layoutOnly));
    const practice = plan.days.flatMap(d => d.pages).filter(p => p.type === "practice").length;
    expect(practice).toBeGreaterThan(0);
    expect(calls).toMatchObject({ full: practice, opened: 1, closed: 1 });
  });

  it("searches again with today's full checks when a kept page passed its trial but does not print", async () => {
    const full: Verdict = (page) => (page.type === "practice" && page.questions.length > 6 ? unprinted : { ok: true });
    const { fit, calls } = check({ trial: layoutOnly, inked: full, full });
    const plan = await prepareWorkbookCapacity(input(), fit);
    expect(plan).toEqual(await today(full));
    expect(plan).not.toEqual(await today(layoutOnly));
    expect(calls).toMatchObject({ opened: 1, closed: 1 });
  });

  it("refuses a book only on today's full checks", async () => {
    const tooTall: Verdict = () => ({ ok: false, problems: [{ question: null, reason: "The content exceeds the page height." }] });
    const refused = check({ trial: tooTall, inked: tooTall, full: tooTall });
    await expect(prepareWorkbookCapacity(input(), refused.fit)).rejects.toThrow(CapacityProblem);
    expect(refused.calls.full).toBeGreaterThan(0);
    expect(refused.calls.closed).toBe(1);
    const mistaken = check({ trial: tooTall, inked: tooTall, full: layoutOnly });
    expect(await prepareWorkbookCapacity(input(), mistaken.fit)).toEqual(await today(layoutOnly));
  });

  it("closes the trials when one throws", async () => {
    const { fit, calls } = check({ trial: () => { throw new Error("stopped"); }, inked: layoutOnly, full: layoutOnly });
    await expect(prepareWorkbookCapacity(input(), fit)).rejects.toThrow("stopped");
    expect(calls).toMatchObject({ full: 0, closed: 1 });
  });

  it("guards the trials as well as the full checks, and still closes them", async () => {
    let lost = false;
    const { fit, calls } = check({ trial: layoutOnly, inked: layoutOnly, full: layoutOnly });
    const guarded = guardedFitCheck(fit, () => { if (lost) throw new Error("lost"); });
    const page: DraftPage = { number: 3, dayLabel: null, type: "practice", qrToken: "t", questions: [] };
    const trials = guarded.trials!();
    await trials.fits(page, book);
    lost = true;
    await expect(trials.fits(page, book)).rejects.toThrow("lost");
    await expect(trials.fitsInked(page, book)).rejects.toThrow("lost");
    await expect(guarded.fits(page, book)).rejects.toThrow("lost");
    await trials.close();
    expect(calls).toMatchObject({ trial: 1, inked: 0, full: 0, closed: 1 });
    expect(guardedFitCheck({ fits: fit.fits }, () => undefined).trials).toBeUndefined();
  });
});
