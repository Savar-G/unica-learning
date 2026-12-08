import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { childDetails } from "./account-child-details";

// One section per child on the Account tab (#555). The rows come back only for the parent's own children.
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const EMPTY = { learning_styles: [], interests: [], learning_note: null, math_feeling: null, learning_goal: null, weekly_time: null };
const NO_REGION = { country: null, subdivision: null, province: "other" };
const ASHA = { id: "c1", first_name: "Asha", grade: 3, ...EMPTY, ...NO_REGION };
const OMAR = { id: "c2", first_name: "Omar", grade: 0, ...EMPTY, ...NO_REGION, interests: ["space"], math_feeling: "avoids", learning_note: "Long division" };

function dbWith(result: { data: unknown[] | null; error: { message: string } | null }) {
  const asked: string[] = [];
  const query = {
    select: (columns: string) => { asked.push(columns); return query; },
    order: () => query,
    then: (resolve: (r: typeof result) => unknown) => resolve(result),
  };
  return { asked, db: { from: () => query } as unknown as Parameters<typeof childDetails>[0] };
}
const render = async (rows: unknown[]) => renderToStaticMarkup(await childDetails(dbWith({ data: rows, error: null }).db, "snapshot"));

it("has one section per child, each with the first name and the learning card", async () => {
  const out = await render([ASHA, OMAR]);
  expect(out.match(/class="acd-child"/g)).toHaveLength(2);
  expect(out).toContain('value="Asha"');
  expect(out).toContain('value="Omar"');
  expect(out).toContain('href="/account/learning/c1"');
  expect(out).toContain('href="/account/learning/c2"');
});

it("offers a separate named delete for each child", async () => {
  const out = await render([ASHA, OMAR]);
  expect(out).toContain("Delete Asha");
  expect(out).toContain("Delete Omar");
  expect(out).toContain("Your account and other children stay");
});

it("shows the saved answers, or says there are none, and links to the one learning card page", async () => {
  const out = await render([ASHA, OMAR]);
  expect(out).toContain("Long division");
  expect(out).toContain("<b>Interested in:</b>");
  expect(out).toContain("No answers yet.");
  expect(out).toContain("Tell us how Asha learns");
  expect(out).toContain("Change how Omar learns");
});

it("shows the school grade with no way to change it here, only the support email", async () => {
  const out = await render([ASHA, OMAR]);
  expect(out).toContain("School grade: Grade 3");
  expect(out).toContain("School grade: Kindergarten");
  expect(out).toContain('href="mailto:contact@unicalearning.com"');
  expect(out).not.toMatch(/name="grade"|role="radiogroup"/);
  // The only selects are where each child lives.
  expect(out.match(/<select id="[^"]+"/g)).toEqual(['<select id="child-region-c1-country"', '<select id="child-region-c2-country"']);
});

it("shows where each child lives: the stored region, a named v1 province in Canada, or a choice for a legacy 'other' child", async () => {
  const region = (country: string | null, subdivision: string | null, province: string) => ({ country, subdivision, province });
  const out = await render([{ ...ASHA, ...region("US", "TX", "other") }, { ...OMAR, ...region(null, null, "ON") }, { ...ASHA, id: "c3", first_name: "Lee", ...region(null, null, "other") }]);
  expect(out).toContain("Where Asha lives");
  expect(out).toMatch(/<option value="US" selected="">United States<\/option>/);
  expect(out).toMatch(/<label for="child-region-c1-subdivision">State<\/label>/);
  expect(out).toMatch(/<option value="TX" selected="">Texas<\/option>/);
  expect(out).toMatch(/<label for="child-region-c2-subdivision">Province or territory<\/label>/);
  expect(out).toMatch(/<option value="ON" selected="">Ontario<\/option>/);
  // The legacy child chooses a country first; no province or state list yet.
  expect(out).toMatch(/<select id="child-region-c3-country"[^>]*><option value="" disabled="" selected="">Choose a country<\/option>/);
  expect(out).not.toContain("child-region-c3-subdivision");
});

it("names the child, and never says she or her, in the section and in the form's messages", async () => {
  const out = await render([ASHA]);
  const form = readFileSync("src/components/account-child-name.tsx", "utf8");
  for (const text of [out, form]) expect(text).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
  expect(out).toContain("To change Asha&#x27;s grade");
});

it("says so when the children cannot be read, and shows no empty form", async () => {
  const out = renderToStaticMarkup(await childDetails(dbWith({ data: null, error: { message: "down" } }).db, "snapshot"));
  expect(out).toContain('role="alert"');
  expect(out).not.toContain("<form");
});

it("shows nothing for a family with no children", async () => {
  expect(await render([])).toBe("");
});
