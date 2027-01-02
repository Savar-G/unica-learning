import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import GettingStarted, { metadata } from "@/app/(product)/getting-started/page";
import { GETTING_STARTED_CAPTIONS_SRC, GETTING_STARTED_VIDEO_PATH, GETTING_STARTED_VIDEO_SRC } from "@/lib/getting-started-video";

vi.mock("next/navigation", () => ({ usePathname: () => "/getting-started" }));

describe("the approved getting-started video", () => {
  it("renders a responsive, user-controlled inline player, captions and an account link without requiring sign-in", () => {
    const html = renderToStaticMarkup(createElement(GettingStarted));
    expect(html).toContain("controls=\"\"");
    expect(html).toContain("playsInline=\"\"");
    expect(html).toContain('preload="metadata"');
    expect(html).toContain('width:100%');
    expect(html).toContain('aspect-ratio:16 / 9');
    expect(html).toContain(`src="${GETTING_STARTED_VIDEO_SRC}" type="video/mp4"`);
    expect(html).toContain(`kind="captions" src="${GETTING_STARTED_CAPTIONS_SRC}" srcLang="en"`);
    expect(html).toContain('href="/account"');
    expect(html).not.toMatch(/autoplay|autoPlay|loop=/);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates?.canonical).toBe(GETTING_STARTED_VIDEO_PATH);
  });

  it("ships the approved movie byte-for-byte and timed captions from the final render", () => {
    const movie = readFileSync(`public${GETTING_STARTED_VIDEO_SRC}`);
    expect(createHash("sha256").update(movie).digest("hex")).toBe("2233b9cf6247f1ee6752bbcaf497fee65a1bb617d1c95b5fb506a1a3e6a6d1d5");
    const captions = readFileSync(`public${GETTING_STARTED_CAPTIONS_SRC}`, "utf8");
    expect(captions).toMatch(/^WEBVTT\n/);
    expect(captions).not.toMatch(/VO TBD/);
    expect(captions).toContain("Scan pages");
    expect(captions).toContain("Maya");
    const times = [...captions.matchAll(/(\d\d):(\d\d):(\d\d)\.(\d{3})/g)].map((match) => Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000);
    expect(times.length).toBeGreaterThan(100);
    expect(times.every((time, index) => time >= 0 && time < 167.867 && (index === 0 || time >= times[index - 1]))).toBe(true);
  });
});
