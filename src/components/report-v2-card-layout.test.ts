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

function luminance(hex: string) {
  expect(hex).toMatch(/^#[\da-f]{6}$/i);
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
  const weights = [0.2126, 0.7152, 0.0722];
  return channels.reduce((sum, channel, index) => {
    const srgb = channel / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    return sum + weights[index] * linear;
  }, 0);
}

it.each([1440, 390])("keeps the Goal headline readable at %ipx", (width) => {
  const { innerWidth, innerHeight } = window;
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/report-v2-card.css", "utf8");
  const card = document.createElement("article");
  card.className = "report-v2-card";
  card.innerHTML = `<section class="report-v2-placement">
    <div class="report-v2-goal"><p class="report-v2-value">Grade 5</p></div>
  </section>`;
  document.head.append(style);
  document.body.append(card);
  try {
    window.resizeTo(width, 900);
    const headline = card.querySelector(".report-v2-value")!;
    const { color, fontSize, fontWeight } = getComputedStyle(headline);
    const foreground = luminance(color);
    // Happy DOM does not retain layered gradients in computed styles. Read the authored stops.
    const gradient = style.textContent?.match(/\.report-v2-placement\s*\{\s*background:\s*([^;]+);/i)?.[1];
    const stops = gradient?.match(/#[\da-f]{6}\b/gi) ?? [];
    expect(stops.length).toBeGreaterThan(0);
    const large = parseFloat(fontSize) >= 24 || (parseFloat(fontSize) >= 18.66 && Number(fontWeight) >= 700);

    for (const stop of stops) {
      const background = luminance(stop);
      const contrast = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      expect(contrast, `${color} against ${stop}`).toBeGreaterThanOrEqual(large ? 3 : 4.5);
    }
  } finally {
    window.resizeTo(innerWidth, innerHeight);
    card.remove();
    style.remove();
  }
});
