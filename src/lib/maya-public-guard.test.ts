import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SHOW_VOICE_DEMO as SHOW_HOME_VOICE_DEMO } from "@/components/guidance-demo";
import Home from "@/app/(site)/page";

vi.mock("@/components/card-return", () => ({ CardReturn: () => null }));

describe("public Maya copy", () => {
  it("renders the workbook spread on the home page", () => {
    const html = renderToStaticMarkup(createElement(Home));
    expect(html).toContain("/whats-included/book/leah-plan.webp");
    expect(html).toContain("/whats-included/book/leah-page-1.webp");
  });

  it("renders the Maya demo on the home page", () => {
    const html = renderToStaticMarkup(createElement(Home));
    expect(html).toContain("/video/guidance-demo.mp4");
    expect(html).toContain("/video/guidance-demo-board.mp4");
    expect(html).toContain("What Maya does");
  });

  it("keeps the workbook spread and both demo variants out of the initial preload", () => {
    const html = renderToStaticMarkup(createElement(Home));
    const videos = html.match(/<video\b[^>]*>/g) ?? [];
    expect(videos).toHaveLength(2);
    for (const video of videos) {
      expect(video).toContain('loading="lazy"');
      expect(video).toContain('preload="none"');
      expect(video).toContain("controls");
    }
    expect(html).not.toMatch(/<link\b[^>]*leah-(?:plan|page-1)\./);
    const pages = html.match(/<img\b[^>]*leah-(?:plan|page-1)\.[^>]*>/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(2);
    for (const page of pages) expect(page).toContain('loading="lazy"');
  });

  it("shows the home demo", () => {
    expect(SHOW_HOME_VOICE_DEMO).toBe(true);
  });

  it("does not render unrelated hidden images on the home page", () => {
    for (const page of [Home]) {
      const html = renderToStaticMarkup(createElement(page));
      expect(html).not.toMatch(/app-marked\.png|dash-overview\.webp|dash-side\.png|dash\.jpg|app-callnotes\.png|Companion calls|call notes|Numbers on this page are made up|Every scan updates your dashboard/i);
    }
  });
});
