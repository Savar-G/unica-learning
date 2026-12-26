import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");

it("shows the site's own font even on a page that forgets its style wrapper", () => {
  const fonts = [...read("src/ds/styles/base.css").matchAll(/--(?:serif|sans):([^;]+);/g)].map(([, value]) => value);
  expect(fonts).toHaveLength(2);
  for (const font of fonts) expect(font).toMatch(/^var\(--font-geist/);
  expect(read("src/app/layout.tsx")).not.toMatch(/next\/font\/local/);
});
