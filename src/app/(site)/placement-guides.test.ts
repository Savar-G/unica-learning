import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { llmsTxt } from "@/lib/ai-summary";
import { getResource } from "@/lib/resources";
import { assessmentSteps, guideAvailability } from "@/lib/assessment-start-copy";
import Assessment from "./math-assessment/page";
import USAssessment, { metadata } from "./math-assessment/us/page";
import Sample from "./sample-report/page";

vi.mock("server-only", () => ({}));

const us = "/math-assessment/us";
const guide = "/resources/math-workbook-placement";

it("makes both guides discoverable from the assessment page and AI summary", () => {
  const main = renderToStaticMarkup(createElement(Assessment));
  for (const path of [us, guide]) {
    expect(main).toContain('href="' + path + '"');
    expect(llmsTxt()).toContain(path);
  }
  expect(renderToStaticMarkup(createElement(Sample))).toContain('href="' + guide + '"');
});

it("explains free US access, the US price and the BC curriculum before the body CTA", () => {
  const html = renderToStaticMarkup(createElement(USAssessment));
  const main = html.slice(html.indexOf("<main"));
  const offer = main.split('href="/start"')[0];
  expect(offer).toContain("Grades 3 to 12");
  expect(offer).toContain("No credit card, paid trial or school login");
  expect(offer).toMatch(/USD (<!-- -->)?55\.99(<!-- -->)? a month/);
  expect(offer).toContain("British Columbia curriculum, not your state’s standards");
  expect(main).toContain('href="/start"');
  expect(main).toContain('href="/sample-report"');
  expect(main.replaceAll("&#x27;", "'")).toContain(assessmentSteps.start);
  expect(main).toContain("eight of twelve parts");
  expect(main).toContain('href="' + guide + '"');
  expect(String(metadata.alternates?.canonical)).toContain(us);
});

it("separates working level, series placement and paid eligibility", () => {
  const guide = getResource("math-workbook-placement")!;
  const html = renderToStaticMarkup(createElement(guide.Body));
  expect(html).toContain("publisher’s placement instructions");
  expect(html).toContain("22 of 24");
  expect(html).toContain("9 + 7 = 10 + □");
  expect(html).toContain("The missing number is 6");
  expect(html).toContain("ships within Canada and the United States");
  expect(html).toContain('href="/math-assessment/us#homeschool"');
});

it("lets a parent preview the report and start before browsing other tools, then start again after the example", () => {
  const html = renderToStaticMarkup(createElement(Assessment)).split("<main")[1].split("</main>")[0];
  expect(html.replace(/\s+/g, " ")).toMatch(/href="\/sample-report".*No card.*href="\/start".*href="\/math-gap-checker".*id="example".*8 \+ 6.*href="\/start"/);
  expect(html.match(/Your child takes the test on a laptop or tablet\./g)).toHaveLength(2);
});

it.each([
  ["2-12", "3-12", "Grades 3 to 12 are open now."],
  ["2-8", "5-12", "Grades 5 to 8 are open now."],
  ["2-6", "6-12", "Grade 6 is open now."],
  ["2-15", "3-15", "Grades 3 to 12 are open now."],
  ["2-4", "7-10", "Check grade availability"],
  ["invalid", "3-12", "Check grade availability"],
])("shows the open grades for levels %s and grades %s", (levels, grades, expected) => {
  expect(guideAvailability({ ASSESSMENT_V2_ENABLED: "on", ASSESSMENT_V2_LIVE_LEVELS: levels, ASSESSMENT_V2_LIVE_GRADES: grades })).toContain(expected);
});

it("avoids promising an open grade on the account-first or paused paths", () => {
  expect(guideAvailability({ ASSESSMENT_V2_ENABLED: "test-only" })).toContain("parent account");
  expect(guideAvailability({ ASSESSMENT_V2_ENABLED: "on", SIGNUP_PAUSE_FROM: "2026-12-07T20:00:00Z" })).toContain("paused");
});
