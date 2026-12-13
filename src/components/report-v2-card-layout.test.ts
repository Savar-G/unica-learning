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
