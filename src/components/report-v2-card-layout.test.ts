// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GRAPH_READING_ITEMS, graphReadingPrompt, graphReadingSpec } from "@/lib/workbook-v2/shapes/graph-reading";
import { PlacementGraph } from "./placement-graph";
import { QuestionPrompt } from "./report-v2-card-layout";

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
    <p class="report-v2-place">Working at <b>Grade 4</b>, goal is <b class="report-v2-goal">Grade 5</b></p>
  </section>`;
  document.head.append(style);
  document.body.append(card);
  try {
    window.resizeTo(width, 900);
    const headline = card.querySelector(".report-v2-place")!;
    const { fontSize, fontWeight } = getComputedStyle(headline);
    const colors = [headline, card.querySelector(".report-v2-goal")!].map((part) => getComputedStyle(part).color);
    expect(new Set(colors).size).toBe(2);
    const gradient = style.textContent?.match(/\.report-v2-placement\s*\{\s*background:\s*([^;]+);/i)?.[1];
    const stops = gradient?.match(/#[\da-f]{6}\b/gi) ?? [];
    expect(stops.length).toBeGreaterThan(0);
    const large = parseFloat(fontSize) >= 24 || (parseFloat(fontSize) >= 18.66 && Number(fontWeight) >= 700);

    for (const color of colors) for (const stop of stops) {
      const foreground = luminance(color);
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

it.each(GRAPH_READING_ITEMS.map(({ shape }) => shape))("draws the graph the child answered for %s", (shape) => {
  const spec = graphReadingSpec(shape, { a: 1, b: 1 })!;
  const question = "What is the vertex of the parabola shown?";
  const text = graphReadingPrompt({ graph: () => spec, question }, { a: 1, b: 1 });
  const host = document.createElement("p");
  const child = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(QuestionPrompt, { text }));
  const description = text.slice(0, -question.length - 1);
  child.innerHTML = renderToStaticMarkup(createElement(PlacementGraph, { spec, description }));

  expect(host.firstChild?.textContent).toBe(question);
  const graph = host.querySelector("span.pv2-graph svg")!;
  expect(graph.getAttribute("aria-label")).toBe(description);
  const ids = (html: string) => html.replace(/pv2-graph-[^")]*(?=["\)])/g, (name) => /^pv2-graph-(axis|rule|curve|point|number|label)$/.test(name) ? name : "clip");
  expect(ids(graph.innerHTML)).toBe(ids(child.querySelector("figure.pv2-graph svg")!.innerHTML));
});

it.each([
  ["□\n5)40", "40 ÷ 5"], ["□R□\n27)351", "351 ÷ 27"], ["181\n× 6", "181 × 6"], ["12÷3=□", "12 ÷ 3"], ["Solve 2x = 8", "Solve 2x = 8"],
])("prints %j on one line as %s", (text, printed) => {
  const host = document.createElement("p");
  host.innerHTML = renderToStaticMarkup(createElement(QuestionPrompt, { text }));
  expect(host.textContent?.replace(/\s+/g, " ").trim()).toBe(printed);
});
