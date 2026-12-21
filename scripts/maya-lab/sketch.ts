import { counts, type Lesson } from "./lesson";
import { bridge, type Visual } from "./visuals";

const glyph: Record<string, string> = {
  "0": "M15 2 C-1 1 -5 42 14 40 C31 39 33 0 14 2",
  "1": "M4 11 L15 2 L14 39 M5 40 L24 39",
  "2": "M2 10 Q7 -2 18 2 Q39 9 2 38 Q10 37 28 39",
  "3": "M2 4 Q15 1 26 2 L12 18 C37 12 31 47 9 39 L3 36",
  "4": "M15 1 L1 26 L29 25 M22 10 L21 41",
  "5": "M27 2 L7 2 L4 18 C35 7 34 46 9 39 Q4 38 1 34",
  "6": "M23 1 C6 8 -8 42 15 40 C36 38 29 8 4 22",
  "7": "M2 3 L28 2 Q16 22 10 40",
  "8": "M15 19 C-7 9 7 -3 19 2 C31 8 23 14 15 19 C-2 27 -2 41 14 40 C31 40 32 25 15 19",
  "9": "M25 14 C25 -6 1 -2 2 14 C3 29 23 20 26 6 Q24 24 9 40",
  "-": "M2 22 L26 21",
  "+": "M2 22 L26 21 M14 8 L14 35",
  "=": "M2 16 L27 15 M2 27 L26 26",
  "?": "M2 9 C7 -6 34 0 24 14 Q12 22 13 29 M13 39 L14 39",
};
const line = (d: string, i = 0, color = "blue") =>
  '<path class="stroke ' + color + '" pathLength="1" d="' + d + '" data-order="' + i + '"/>';
function write(value: string, x: number, y: number, scale = 1) {
  return (
    '<g transform="translate(' +
    x +
    " " +
    y +
    ") scale(" +
    scale +
    ')">' +
    Array.from(
      value,
      (v, i) => '<g transform="translate(' + i * 39 + " " + (i % 2) + ') rotate(-2)">' + line(glyph[v], i) + "</g>",
    ).join("") +
    "</g>"
  );
}
function caption(text: string, x: number, y: number) {
  return '<text x="' + x + '" y="' + y + '" text-anchor="middle">' + text + "</text>";
}
export function mathSketch(s: Lesson, action: Visual) {
  const units = counts(s).ones;
  const take = s.right % 10;
  const tens = s.focus === "tens";
  const left = tens ? Math.floor(s.left / 10) + (s.add ? 1 : -1) : (s.left % 10) + (s.add ? 0 : 10);
  const right = tens ? Math.floor(s.right / 10) : take;
  const expr = left + (s.add ? "+" : "-") + right + "=?";
  if (action === "clear") return "";
  if (action === "none" && s.focus === "example")
    return caption("Smaller example", 250, 35) + write(s.add ? "8+5=?" : "13-6=?", 118, 66, 1.2);
  if (action === "exchange") {
    const rod =
      line("M48 36 h258 v23 H48 Z") +
      Array.from({ length: 9 }, (_, i) => line("M" + (48 + (i + 1) * 25.8) + " 36 v23", i)).join("");
    const singles = Array.from({ length: 10 }, (_, i) => line("M" + (35 + i * 29) + " 112 h21 v21 h-21 Z", i + 4)).join(
      "",
    );
    return (
      rod +
      singles +
      line(s.add ? "M176 100 V71 m-10 10 10 -10 10 10" : "M176 69 V99 m-10 -10 10 10 10 -10", 5, "orange") +
      caption("1 ten", 408, 53) +
      caption("10 ones", 408, 129)
    );
  }
  if (action === "none" && !s.add && !s.traded && s.focus === "none") {
    const rods = Array.from({ length: counts(s).tens }, (_, i) => {
      const x = 36 + 25 * i;
      return (
        line("M" + x + " 24h13v85h-13Z", i) +
        (s.tens.includes(i) ? line("M" + (x - 4) + " 115 l21 -99", i + 2, "graphite") : "")
      );
    }).join("");
    const dots = Array.from({ length: units }, (_, i) => {
      const x = 300 + i * 42;
      return (
        line("M" + x + " 53c-18 -1 -18 29 0 28 c17 0 17 -29 0 -28", 5 + i, "blue counter") +
        (s.ones.includes(i) ? line("M" + (x - 14) + " 82l28 -30", i + 5, "graphite") : "")
      );
    }).join("");
    return rods + dots + caption("Tens", 130, 145) + caption("Ones", 355, 145);
  }
  if (action === "equation" || (tens && action !== "dots")) {
    const scale = Math.min(1.4, 420 / (expr.length * 39));
    return (
      caption(
        tens ? (s.add ? "Tens after bundling" : "Tens after trading") : s.add ? "Ones" : "Ones after trading",
        250,
        33,
      ) +
      write(expr, 250 - expr.length * 19 * scale, 59, scale) +
      line("M125 139 Q233 143 376 136", 7, "orange")
    );
  }
  const dots = Array.from({ length: units }, (_, i) => {
    const x = 39 + (i % 6) * 40,
      y = 36 + Math.floor(i / 6) * 41;
    const color = s.add && !s.traded && i >= s.left % 10 ? "orange" : "blue";
    return (
      line("M" + x + " " + (y - 12) + "c-16 -1 -17 25 0 24 c16 0 16 -25 0 -24", i, color + " counter") +
      (s.ones.includes(i) ? line("M" + (x - 13) + " " + (y + 13) + "l27 -27", i + 1, "graphite") : "")
    );
  }).join("");
  const counted = units - s.ones.length;
  const prompt =
    s.traded && !s.add && (s.focus === "remaining" || s.focus === "remove")
      ? units + "-" + take + "=?"
      : String(counted);
  return (
    dots +
    write(prompt, 365 - prompt.length * 15, 49, 0.82) +
    caption(prompt.length > 2 ? "ones left?" : s.ones.length ? "uncrossed" : "ones", 365, 117)
  );
}
export function numberLine(s: Lesson, landing?: number) {
  const { start, first, second, finish } = bridge(s);
  const min = Math.min(finish, start, 10) - 1,
    max = Math.max(finish, start, 10) + 1;
  const x = (n: number) => 24 + ((n - min) * 450) / (max - min);
  const jump = (a: number, b: number, label: number, i: number) => {
    const mid = (x(a) + x(b)) / 2;
    const dir = Math.sign(b - a);
    return (
      line(
        "M" +
          x(a) +
          " 103 Q" +
          mid +
          " -8 " +
          x(b) +
          " 103 m" +
          -dir * 2 +
          " -16 l" +
          dir * 2 +
          " 16 l" +
          -dir * 14 +
          " -7",
        i,
        i ? "orange" : "blue",
      ) + caption((label > 0 ? "+" : "−") + Math.abs(label), mid, 34)
    );
  };
  return (
    '<path d="M12 108 H488" stroke="currentColor" stroke-width="2"/>' +
    Array.from(
      { length: max - min + 1 },
      (_, i) => line("M" + x(min + i) + " 102 v12", 0, "graphite") + caption(String(min + i), x(min + i), 143),
    ).join("") +
    jump(start, 10, first, 0) +
    (landing === finish ? jump(10, finish, second, 1) : "")
  );
}
const rendered = new WeakMap<SVGSVGElement, string>();
export function trace(svg: SVGSVGElement, markup: string) {
  if (rendered.get(svg) === markup) return;
  rendered.set(svg, markup);
  svg.innerHTML = markup;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    for (const path of svg.querySelectorAll<SVGPathElement>(".stroke")) {
      path.animate([{ strokeDashoffset: "1" }, { strokeDashoffset: "0" }], {
        duration: 310,
        delay: Number(path.dataset.order) * 55,
        fill: "backwards",
        easing: "ease-out",
      });
    }
}
