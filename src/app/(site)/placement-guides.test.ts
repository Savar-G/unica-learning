import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { llmsTxt } from "@/lib/ai-summary";
import { getResource } from "@/lib/resources";
import { assessmentSteps } from "@/lib/assessment-start-copy";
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

it("explains free US access and the delivery limit before the body CTA", () => {
  const html = renderToStaticMarkup(createElement(USAssessment));
  const main = html.slice(html.indexOf("<main"));
  const offer = main.split('href="/start"')[0];
  expect(offer).toContain("Grades 3 to 12");
  expect(offer).toContain("No credit card, paid trial or school login");
  expect(offer).toContain("only within Canada");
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
  expect(html).toContain("ships within Canada");
  expect(html).toContain('href="/math-assessment/us#homeschool"');
});
