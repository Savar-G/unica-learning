// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlacementGraph } from "./placement-graph";
import { graphPrompt, PLACEMENT_AXES } from "@/lib/workbook-v2/graph-spec";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { GRAPH_READING_ITEMS } from "@/lib/workbook-v2/shapes/graph-reading";

/** One test question of each item: its two numbers and its key. */
const TEST: Record<string, [number, number, string]> = {
  "graph.read-slope": [2, 1, "2"], "graph.read-y-intercept": [1, -2, "-2"], "graph.read-x-intercept": [2, 1, "2"],
  "graph.read-meet": [1, 2, "(1, 2)"], "graph.read-vertex": [2, -3, "(2, -3)"], "graph.read-turning-point": [-1, 3, "(-1, 3)"],
  "graph.read-line-parabola": [-1, 2, "(1, 0)"],
};

function drawn(shape: string) {
  const [a, b, key] = TEST[shape];
  const tokens = (SHAPES.get(shape)!.face({ a, b }) as { tokens: { pieces: string[] }[] }).tokens;
  const read = graphPrompt(`${tokens.map(t => t.pieces.join("")).join(" ")}□`)!;
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(PlacementGraph, read));
  const svg = host.querySelector("svg")!;
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(" ").map(Number);
  // The picture point of a graph point, from the drawn grid: the axes and the outermost rules.
  const rules = [...svg.querySelectorAll("[data-part=grid] line")];
  const xs = rules.filter(l => l.getAttribute("x1") === l.getAttribute("x2")).map(l => Number(l.getAttribute("x1")));
  const ys = rules.filter(l => l.getAttribute("y1") === l.getAttribute("y2")).map(l => Number(l.getAttribute("y1")));
  const cell = (Math.max(...xs) - Math.min(...xs)) / (PLACEMENT_AXES.x.max - PLACEMENT_AXES.x.min);
  const at = (x: number, y: number) => [Math.min(...xs) + (x - PLACEMENT_AXES.x.min) * cell, Math.max(...ys) - (y - PLACEMENT_AXES.y.min) * cell];
  return { svg, read, key, rules, xs, ys, at, box: { vx, vy, vw, vh } };
}

/** The vertices of a path of M and L commands. */
const vertices = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
/** Whether a path passes through a picture point within a hair. */
function through(d: string, [px, py]: number[]): boolean {
  const v = vertices(d);
  return v.slice(1).some(([x2, y2], i) => {
    const [x1, y1] = v[i];
    if (px < Math.min(x1, x2) - 0.01 || px > Math.max(x1, x2) + 0.01) return false;
    const cross = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
    return Math.abs(cross) / Math.hypot(x2 - x1, y2 - y1) < 0.05;
  });
}

describe("the placement graph", () => {
  for (const { shape, topic } of GRAPH_READING_ITEMS) {
    it(`${topic}: draws ruled axes, integer labels with the origin, and its line or curve through the key`, () => {
      const { svg, read, key, rules, xs, ys, at, box } = drawn(shape);
      expect(svg.getAttribute("role")).toBe("img");
      expect(svg.getAttribute("aria-label")).toBe(read.description);
      // 13 grid lines each way, two of them the axes, at x = 0 and y = 0.
      expect(rules).toHaveLength(26);
      const axes = rules.filter(l => l.hasAttribute("data-axis"));
      expect(axes).toHaveLength(2);
      const [ox, oy] = at(0, 0);
      expect(axes.map(l => [l.getAttribute("x1") === l.getAttribute("x2") ? Number(l.getAttribute("x1")) : Number(l.getAttribute("y1"))])).toEqual([[ox], [oy]]);
      expect(Number(axes[0].getAttribute("stroke-width"))).toBeGreaterThan(Number(rules[0].getAttribute("stroke-width")));
      // Whole-number labels from −6 to 6 along both edges, 0 once, and every label inside the picture, outside the grid.
      const labels = [...svg.querySelectorAll("[data-part=labels] text")];
      const texts = labels.map(t => t.textContent);
      for (let n = -6; n <= 6; n++) expect(texts.filter(t => t === (n < 0 ? `−${-n}` : String(n)))).toHaveLength(n === 0 ? 1 : 2);
      expect(texts).toEqual(expect.arrayContaining(["x", "y"]));
      for (const t of labels) {
        const [x, y] = [Number(t.getAttribute("x")), Number(t.getAttribute("y"))];
        expect(x >= box.vx && x <= box.vx + box.vw && y >= box.vy && y <= box.vy + box.vh).toBe(true);
        expect(x > Math.min(...xs) + 1 && x < Math.max(...xs) - 1 && y > Math.min(...ys) + 1 && y < Math.max(...ys) - 1, t.textContent!).toBe(false);
      }
      // Lines and curves are drawn heavier than the axes and clipped to the grid.
      const curves = [...svg.querySelectorAll("[data-part=curves] path")];
      for (const c of curves) expect(Number(c.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(3);
      const numbers = key.match(/-?\d+/g)!.map(Number);
      if (numbers.length === 2) {
        // The key point is on every line and curve drawn.
        expect(curves.length).toBeGreaterThan(0);
        for (const c of curves) expect(through(c.getAttribute("d")!, at(numbers[0], numbers[1])), `${c.getAttribute("data-kind")} through ${key}`).toBe(true);
      } else if (shape === "graph.read-x-intercept") {
        // The line through the two marked points crosses the x-axis at the key.
        const dots = [...svg.querySelectorAll("[data-part=points] circle")].map(c => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
        expect(dots).toHaveLength(2);
        const [kx, ky] = at(numbers[0], 0);
        expect((dots[1][0] - dots[0][0]) * (ky - dots[0][1]) - (dots[1][1] - dots[0][1]) * (kx - dots[0][0])).toBeCloseTo(0, 6);
      } else {
        expect(curves).toHaveLength(1);
        const v = vertices(curves[0].getAttribute("d")!);
        const [, y0] = at(0, Number(key)), [ox2] = at(0, 0);
        if (shape === "graph.read-y-intercept") expect(through(curves[0].getAttribute("d")!, [ox2, y0])).toBe(true);
        else {
          // The slope: rise over run between the two marked points, on the line.
          const dots = [...svg.querySelectorAll("[data-part=points] circle")].map(c => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
          for (const dot of dots) expect(through(curves[0].getAttribute("d")!, dot)).toBe(true);
          expect(-(dots[1][1] - dots[0][1]) / (dots[1][0] - dots[0][0])).toBeCloseTo(Number(key));
          expect(v).toHaveLength(2);
        }
      }
    });
  }
});

describe("the graph for a screen reader", () => {
  const prompt = "A line passes through (-4, -5) and (5, 4). A parabola passes through (-5, 0), (-4, -3) and (-1, 0). What is the meeting point with the greater x-coordinate?";
  const { spec, description } = graphPrompt(prompt)!;
  const render = (inline?: boolean) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PlacementGraph, { spec, description, inline }));
    return host;
  };

  it("follows the picture with a table of heights that takes no focus", () => {
    const host = render();
    const parts = [...host.querySelectorAll("svg, table")].map(n => n.tagName.toLowerCase());
    expect(parts).toEqual(["svg", "table"]);
    expect(host.querySelector("[data-part=table]")?.className).toBe("pv2-sr");
    expect(host.querySelector("caption")?.textContent).toBe("The same graph as a table: y for each x on the grid");
    expect([...host.querySelectorAll("thead th[scope=col]")].map(n => n.textContent)).toEqual(["x", "Line, y", "Parabola, y"]);
    expect(host.querySelectorAll("tbody th[scope=row]")).toHaveLength(13);
    expect(host.querySelectorAll("a, button, input, [tabindex]")).toHaveLength(0);
    expect(host.textContent).not.toMatch(/meet|cross|same point|answer/i);
  });

  it("leaves the table out of the report", () => {
    expect(render(true).querySelector("table")).toBeNull();
  });
});
