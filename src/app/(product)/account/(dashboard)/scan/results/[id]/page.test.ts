import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import ScanResultsPage from "./page";
import { resultsTitle } from "@/lib/scan-page-results";

const PHOTO = "6f1c2a3b-0000-4000-8000-000000000009";
const state = vi.hoisted(() => ({ dashboard: true, access: true, data: { child: "Leah", day: "Day 9" as string | null, page: 67 as number | null, photo: null, questions: [], budgetHeld: false, unfinished: false } }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/scan/results", notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/scan-photo-server", () => ({ scanSession: async () => ({ admin: {}, parent: "p1", active: async () => true }) }));
vi.mock("@/lib/scan-marking-server", () => ({ markingAccess: async () => state.access, readScanMarking: async () => ({}) }));
vi.mock("@/lib/scan-page-results-server", () => ({ readScanResultsPage: async () => state.data }));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => (state.dashboard ? { children: [] } : null) }));
vi.mock("@/components/scan-page-results", () => ({
  ScanPageResults: ({ photoAction }: { photoAction?: { label: string; href: string } | null }) => createElement("p", null, `results${photoAction ? ` · ${photoAction.label} ${photoAction.href}` : ""}`),
}));

const render = async () => renderToStaticMarkup(await ScanResultsPage({ params: Promise.resolve({ id: PHOTO }) }) as ReactElement);
beforeEach(() => { state.dashboard = true; state.access = true; state.data = { ...state.data, day: "Day 9", page: 67 }; });

it("names the page in the top bar under Scan pages, with the retake link on the photo card and a refresh", async () => {
  const out = await render();
  expect(out).toContain('<a class="pd-crumb" href="/account/scan">Scan pages</a><span class="pd-crumb-sep" aria-hidden="true">›</span><h1>Day 9, page 67</h1>');
  expect(out).toContain("results · Take another photo /account/scan");
  expect(out).toContain(`<form action="/account/scan/results/${PHOTO}"><button type="submit" class="btn ghost sm scan-result-refresh">Refresh results</button></form>`);
  expect(out).not.toContain("support-page");
});

it("keeps the plain support page and its links outside the dashboard", async () => {
  state.dashboard = false;
  const out = await render();
  expect(out).not.toContain("pd-topbar");
  expect(out).toContain('<a href="/account/scan">Back to Scan pages</a>');
  expect(out).toContain('class="scan-link" href="/account/scan">Take another photo</a>');
  expect(out).toContain('class="btn ghost scan-result-refresh"');
});

it("refuses a photo the family cannot see", async () => {
  state.access = false;
  await expect(render()).rejects.toThrow("NOT_FOUND");
});

it("titles the page by its day and page, falling back when either is unknown", () => {
  expect(resultsTitle({ day: "Day 4", page: 29 })).toBe("Day 4, page 29");
  expect(resultsTitle({ day: null, page: 29 })).toBe("Page 29");
  expect(resultsTitle({ day: "Day 4", page: null })).toBe("Page results");
});
