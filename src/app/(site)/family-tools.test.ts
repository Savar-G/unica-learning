import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import ResourceArticle from "./resources/[slug]/page";
import ResourcesHub from "./resources/page";
import MathGapChecker from "./math-gap-checker/page";
import SampleReportPage from "./sample-report/page";
import { getResource } from "@/lib/resources";

vi.mock("server-only", () => ({}));

it("shows the high school guide by name and keeps the grade grid for numbered guides", () => {
  const html = renderToStaticMarkup(createElement(ResourcesHub));
  expect(html).toContain("<h3>How to check a teenager’s math foundations</h3>");
  expect(html).not.toContain(">Grade </span>");
  const guide = getResource("high-school-math-assessment")!;
  const body = renderToStaticMarkup(createElement(guide.Body));
  expect(body).toContain("x = ⅝");
  expect(body).toContain("waitlist");
  expect(body).toContain("Pre-Calculus 12");
});

it("includes all five exercises and assessment links before hydration", () => {
  const html = renderToStaticMarkup(createElement(MathGapChecker));
  expect(html.match(/<details class="gap-check">/g)).toHaveLength(5);
  expect(html).not.toMatch(/<details[^>]+name=/);
  expect(html.match(/What if they get stuck/g)).toHaveLength(5);
  expect(html.match(/href="\/start"/g)?.length).toBeGreaterThanOrEqual(5);
  expect(html).toContain('href="/resources/high-school-math-assessment"');
});

it("labels the printable fictional report and includes the actual worked example", () => {
  const html = renderToStaticMarkup(createElement(SampleReportPage));
  const notes = html.split('aria-label="Math teacher meeting">')[1].split("</section>")[0];
  expect(notes).toContain("Fictional sample");
  expect(notes).toContain("The student answered 31. The correct answer is 42.");
  expect(notes).toContain("early sign");
  expect(notes).not.toContain("href=");
});

it("keeps exercise panels on the shared card and heading styles", () => {
  const css = readFileSync("src/app/(site)/math-gap-checker/checker.css", "utf8");
  expect(css).toMatch(/\.gap-task\s*\{[^}]*background:\s*var\(--card\)/);
  expect(css).not.toMatch(/\.gap-answer h2\s*\{[^}]*font-weight:/);
});

it("gives the teacher print button a full mobile tap target", () => {
  const css = readFileSync("src/components/teacher-summary.css", "utf8");
  expect(css).toMatch(/\.meeting-preview \.btn\s*\{[^}]*min-height:\s*44px/);
});

it("shows the actual high school waitlist and updates when Grade 10 opens", async () => {
  const render = async () => {
    const page = await ResourceArticle({
      params: Promise.resolve({ slug: "high-school-math-assessment" }), searchParams: Promise.resolve({}),
    });
    return renderToStaticMarkup(page).split("<main")[1].split("</main>")[0];
  };
  try {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-10");
    vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-9");
    expect(await render()).toContain("Grades 10, 11 and 12 are on the assessment waitlist");
    expect(await render()).toContain("Join the assessment waitlist");
    expect(await render()).not.toContain("Take free assessment");
    vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-10");
    expect(await render()).toContain("Grades 11 and 12 are on the assessment waitlist");
    expect(await render()).toContain("Take free assessment");
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    expect(await render()).toContain("paused");
    expect(await render()).not.toContain('href="/start"');
  } finally {
    vi.unstubAllEnvs();
  }
});
