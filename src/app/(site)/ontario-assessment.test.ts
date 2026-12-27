import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { llmsTxt } from "@/lib/ai-summary";
import Assessment from "./math-assessment/page";
import Ontario, { metadata } from "./math-assessment/ontario-grade-5/page";

vi.mock("server-only", () => ({}));
const path = "/math-assessment/ontario-grade-5";
const render = () => renderToStaticMarkup(createElement(Ontario)).split("<main")[1].split("</main>")[0];

afterEach(() => vi.unstubAllEnvs());

it("connects the Ontario guide to the existing assessment and the AI summary", () => {
  expect(renderToStaticMarkup(createElement(Assessment))).toContain('href="' + path + '"');
  expect(String(metadata.alternates?.canonical)).toContain(path);
  expect(llmsTxt()).toContain(path);
});

it("shows the cost, report requirements and a worked Ontario example before asking for any details", () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-9");
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-9");
  const html = render();
  const lead = html.split('href="/start"')[0];
  expect(lead).toContain("No credit card");
  expect(lead).toContain("Grade 5 is open");
  expect(lead).toContain("phone number");
  expect(lead).toContain('href="/sample-report"');
  expect(html).toContain('href="/start"');
  expect(html).toContain("2/5 = 0.40 = 40%");
  expect(html).toContain("B1.7");
  expect(html).toContain("EQAO");
  expect(html).not.toContain("<input");
});

it("uses waitlist copy when the live levels exclude Grade 5 and respects the pause", () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "6-9");
  expect(render()).toContain("Grade 5 is on the waitlist");
  expect(render()).not.toContain("Take free assessment");
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
  expect(render()).toContain("paused");
  expect(render()).not.toContain('href="/start"');
});

it("explains account-first access when the public rollout is off", () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "off");
  expect(render()).toContain("Create your parent account");
  expect(render()).not.toContain("Grade 5 is open");
});
