// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("gives inline division a 34px prompt font floor", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/placement-v2.css", "utf8");
  document.head.append(style);
  try {
    const rules = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSStyleRule => "selectorText" in rule);
    const division = rules.find((rule) => rule.selectorText === '.pv2-inline-equation[data-form="quotient_remainder"]');
    const font = division?.style.getPropertyValue("--pv2-inline-font") ?? "";
    // A min() outside the clamp can push small screens below its lower bound.
    expect(font).toMatch(/^clamp\(34px,/);
    const question = rules.find((rule) => rule.selectorText.includes(".pv2-inline-equation > .pv2-question"));
    expect(question?.style.fontSize).toBe("var(--pv2-inline-font)");
  } finally {
    style.remove();
  }
});
