import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const RETIRED_PATHS = /whats-included\/wb\b|ASSETS\}\/wb\/|\b(?:leah|mateo)-\d\d-(?:cover|plan|d\dp\d)|samples\/[^"'`\s]*-v2\.webp|deck\/(?:workbook-cover|practice-page)\.jpg|\bapp-next\.png|\bdash-main\.webp/;
const THIS_FILE = "src/lib/old-workbook-pictures-guard.test.ts";
const under = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${entry.parentPath}/${entry.name}`);
const PUBLIC = under("public");
const TEXT = /\.(?:tsx?|m?js|css|html|json|svg|txt|xml|mdx?|webmanifest)$/;
const SOURCE = under("src").filter((file) => TEXT.test(file) && file !== THIS_FILE);
const PUBLIC_TEXT = PUBLIC.filter((file) => TEXT.test(file));
const named = (files: string[]) => files.filter((file) => RETIRED_PATHS.test(readFileSync(file, "utf8")));

describe("pictures of the old printed workbook", () => {
  it("knows the old picture paths and lets the new ones pass", () => {
    for (const old of ["/whats-included/wb/leah-01-cover.jpg", "${ASSETS}/wb/${page}.jpg", "mateo-03-d1p1", "/samples/kai-step-up-v2.webp", "/samples/${FILES[id][n]}-v2.webp", "/deck/practice-page.jpg", "app-next.png"]) expect(old).toMatch(RETIRED_PATHS);
    for (const current of ["/whats-included/book/leah-cover.webp", "/samples/kai-multiplying-practice.webp", "/deck/leah-workbook-page.jpg", "app-next-book.png"]) expect(current).not.toMatch(RETIRED_PATHS);
  });

  it("are not used by the site", () => {
    expect(SOURCE.length).toBeGreaterThan(500);
    expect(named(SOURCE)).toEqual([]);
    expect(named(PUBLIC_TEXT)).toEqual([]);
  });

  it("are not in the public folder", () => {
    expect(PUBLIC.filter((file) => RETIRED_PATHS.test(file))).toEqual([]);
  });

  it("have a current picture for every cover, plan and page of the sample books", () => {
    const pages = ["leah", "mateo"].flatMap((name) => ["cover", "plan", ...Array.from({ length: 8 }, (_, i) => `page-${i + 1}`)].map((page) => `${name}-${page}`));
    expect(PUBLIC).toEqual(expect.arrayContaining([...pages, "leah-next-cover"].map((page) => `public/whats-included/book/${page}.webp`)));
  });
});
