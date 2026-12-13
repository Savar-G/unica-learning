// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("stacks Full Results on phones regardless of what the question contains", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/report-v2-card.css", "utf8");
  document.head.append(style);
  try {
    const phoneRules = Array.from(style.sheet!.cssRules).flatMap(rule =>
      "conditionText" in rule && rule.conditionText === "screen and (max-width: 42rem)"
        ? Array.from((rule as CSSMediaRule).cssRules).filter((nested): nested is CSSStyleRule => "selectorText" in nested)
        : []);
    const includesSelector = (rule: CSSStyleRule, selector: string) => rule.selectorText.split(", ").includes(selector);
    const rows = phoneRules.find(rule => includesSelector(rule, ".report-v2-result-table tbody tr"));
    expect(rows?.style.display).toBe("grid");
    const question = phoneRules.find(rule => rule.selectorText.startsWith(".report-v2-result-table td:first-child,"));
    expect(question?.style.getPropertyValue("grid-column")).toBe("1 / -1");
    const headers = phoneRules.find(rule => rule.selectorText === ".report-v2-result-table thead");
    expect(headers?.style.getPropertyValue("clip-path")).toBe("inset(50%)");
  } finally {
    style.remove();
  }
});
