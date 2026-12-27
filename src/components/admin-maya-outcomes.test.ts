import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { measureLearning } from "@/lib/maya-outcomes";
import type { Evidence } from "@/lib/maya-memory";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { workedSteps, type Operation } from "@/lib/question-package";
import { AdminMayaOutcomes } from "./admin-maya-outcomes";

it("accounts for older work in the total and distinguishes a single missing check", () => {
  const history: Evidence[] = Array.from({ length: 8 }, (_, i) => {
    const operation: Operation = { kind: "subtract", operands: [52, 13 + (i % 6) + Math.floor(i / 6) * 10] };
    return { id: String(i), item: String(i), channel: "chat", at: Date.UTC(2026, i, 1), turns: [],
      result: i === 7 ? "assisted" : i ? "independent" : "wrong",
      pkg: { ...SAMPLE_PACKAGES["subtract-52-28"], operation, steps: workedSteps(operation) } };
  });
  const asOf = Date.UTC(2026, 11, 1);
  const report = (rows: Evidence[]) => renderToStaticMarkup(createElement(AdminMayaOutcomes, {
    report: { asOf, status: "ready", skipped: 0, groups: measureLearning(rows, asOf) },
  }));
  const html = report(history);
  expect(html).toContain("6 of 8 independent overall");
  expect(html).toMatch(/Earlier.*?1 of 2/);
  expect(html).toContain("1 lesson has no confirmed follow-up.");
  expect(report(history.slice(-1))).toContain("Needed help on the only question.");
});
