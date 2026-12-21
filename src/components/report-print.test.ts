import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const printBlocks = (css: string) => {
  const out: string[] = [];
  for (let i = css.indexOf("@media print"); i >= 0; i = css.indexOf("@media print", i + 1)) {
    let depth = 0, j = css.indexOf("{", i);
    const start = j;
    do { depth += css[j] === "{" ? 1 : css[j] === "}" ? -1 : 0; j++; } while (depth > 0 && j < css.length);
    out.push(css.slice(start, j));
  }
  return out.join("\n");
};
const rendered = ["src/components/parent-shell.tsx", "src/components/parent-ui.tsx", "src/components/parent-assessment.tsx"].map(read).join("\n");
const CHROME = [/> :not\(\.pd-main\)/, /> :is\(\.pd-phone-head, \.pd-top-links\)/, /\.pd-view > \.pd-topbar/, /\.pd-page > \.pd-phone-title/];

describe.each([
  ["src/components/report-v2-print.css", ".report-v2-card"],
  ["src/components/report.css", ".prp-report"],
])("print rules in %s", (path, report) => {
  const print = printBlocks(read(path));
  it("name only Parent App classes the shell renders today", () => {
    const classes = [...new Set(print.match(/\.pd-[a-z-]+/g) ?? [])];
    expect(classes.length).toBeGreaterThan(0);
    for (const name of classes) expect(rendered, name).toMatch(new RegExp(`(?<![\\w-])${name.slice(1)}(?![\\w-])`));
  });
  it("hide the sidebar, top bar, phone header, phone title, bottom bar and More sheet around a report", () => {
    const hidden = print.split("display: none")[0].split("}").at(-1)!;
    expect(hidden).toContain(report);
    for (const chrome of CHROME) expect(hidden).toMatch(chrome);
  });
  it("lays the report's wrappers out as blocks", () => {
    for (const wrapper of [".pd-main", ".pd-view", ".pd-page"]) expect(print).toMatch(new RegExp(`\\${wrapper}[^{]*,[^{]*\\{\\s*display: block;`));
  });
});
