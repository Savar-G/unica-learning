import { expect } from "vitest";
import { BOOK_CHECK_STEPS, type BookCheckInput, type BookFinding } from "../checks/book-checks";

/**
 * Times each check of the book. The engine has no clock; the test does. The budget is on the processor time of this
 * process, which other programs on a busy computer do not add to; the time on the clock is printed beside it.
 */
export function timed(input: BookCheckInput) {
  const ms: Record<string, number> = {};
  const findings: BookFinding[] = [];
  const cpu = process.cpuUsage();
  const start = performance.now();
  for (const [name, step] of Object.entries(BOOK_CHECK_STEPS)) {
    const at = performance.now();
    findings.push(...step(input));
    ms[name] = Math.round(performance.now() - at);
  }
  const used = process.cpuUsage(cpu);
  return { findings, ms, totalMs: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000) };
}

/**
 * The processor time one page that the checks read may cost. CI's engine job measured the fake typesetter at 14.2 to
 * 27.2 ms a page over 20 runs and Typst's page images at 23.5 to 46.1 ms a page over 23 runs, the two failures of
 * 2026-11-29 and their slow neighbours among them (docs/ci/README.md). Each budget is about twice the slowest of its
 * own, so a check ten times slower fails and a slow machine does not.
 */
export const MS_A_PAGE = { fake: 55, typst: 90 } as const;

/** Fails with the cost of a page rather than of the book, so the number keeps its meaning if the book grows. */
export function expectWithinBudget(input: BookCheckInput, cpuMs: number, budget: number) {
  const aPage = Math.round((cpuMs / input.pages.length) * 10) / 10;
  expect(aPage, `${cpuMs} ms of processor time, ${aPage} ms a page over ${input.pages.length}`).toBeLessThan(budget);
}
