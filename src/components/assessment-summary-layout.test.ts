import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const layer = (file: string, rule: RegExp) => Number(rule.exec(readFileSync(file, "utf8"))?.[1]);

it("keeps the phone Start plan bar above the cards that follow it, which share one page layer", () => {
  const page = layer("src/ds/styles/base.css", /main > \*\{[^}]*z-index:(\d+)/);
  expect(page).toBeGreaterThan(0);
  expect(layer("src/components/assessment-summary.css", /^\.pas-band \{[^}]*z-index: (\d+)/m)).toBeGreaterThan(page);
});
