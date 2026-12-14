// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the Answer heading on one line", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/report-v2-card.css", "utf8");
  document.head.append(style);
  try {
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule =>
      "conditionText" in rule && rule.conditionText === "screen and (max-width: 42rem)");
    const rules = Array.from(media!.cssRules).filter((rule): rule is CSSStyleRule => "selectorText" in rule);
    const heading = rules.find((rule) => rule.selectorText === ".report-v2-card .report-v2-result-table th:last-child");
    expect(heading?.style.whiteSpace).toBe("nowrap");
    const column = rules.find((rule) => rule.selectorText === ".report-v2-result-table col:last-child");
    expect(column?.style.width).toBe("4.5em");
  } finally {
    style.remove();
  }
});

it("stacks the question above the answers in every full-results table on phones", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/report-v2-card.css", "utf8");
  document.head.append(style);
  try {
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule =>
      "conditionText" in rule && rule.conditionText === "screen and (max-width: 42rem)");
    const rules = Array.from(media!.cssRules).filter((rule): rule is CSSStyleRule => "selectorText" in rule);
    const row = rules.find(rule => rule.selectorText === ".report-v2-result-table tr");
    const question = rules.find(rule => rule.selectorText === ".report-v2-result-table :is(th, td):first-child");
    expect(row?.style.display).toBe("grid");
    expect(question?.style.getPropertyValue("grid-column")).toBe("1 / -1");
  } finally {
    style.remove();
  }
});
