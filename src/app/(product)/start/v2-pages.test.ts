import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /start/test and /start/resume when the v2 gate is closed (UNI-333): a closed switch shows no page, but with
// ASSESSMENT_V2_ENABLED=on a visitor a signup pause closes it to goes to /start, which shows the pause.
const { access } = vi.hoisted(() => ({ access: vi.fn<typeof import("@/lib/assessment-v2-attempt/access-server").assessmentV2Access>() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
vi.mock("@/lib/account-server", () => ({ isPhone: () => false }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({ reportAccount: async () => null, assessmentV2ServerDeps: () => null }));
vi.mock("@/components/placement-v2", () => ({ PlacementTestV2: () => null }));
vi.mock("@/components/placement-v2-desk", () => ({ NoticeScreen: () => null, PlacementFrame: () => null }));
const { default: TestPage } = await import("./test/page");
const { default: ResumePage } = await import("./resume/page");
const { StartTestVisit } = await import("@/components/visit-tags");

const resume = () => ResumePage({ params: Promise.resolve({}), searchParams: Promise.resolve({ attempt: "44444444-4444-4444-8444-444444444444" }) } as PageProps<"/start/resume">);
const start = (query = {}) => TestPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });
const pages = [["/start/test", start], ["/start/resume", resume]] as const;

beforeEach(() => {
  access.mockReset().mockResolvedValue({ open: false, parentId: null });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe.each(pages)("%s", (_path, open) => {
  it("sends a guest a signup pause closes v2 to on to /start with ASSESSMENT_V2_ENABLED=on", async () => {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
    access.mockResolvedValue({ open: false, parentId: null, paused: true });
    await expect(open()).rejects.toThrow("REDIRECT /start");
  });

  it.each(["test-only", "off"])("keeps the 404 for a paused guest with ASSESSMENT_V2_ENABLED=%s", async (value) => {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
    access.mockResolvedValue({ open: false, parentId: null, paused: true });
    await expect(open()).rejects.toThrow("NOT FOUND");
  });

  it.each(["on", "test-only", "off"])("keeps the 404 when the switch, not a pause, closes v2 (%s)", async (value) => {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
    await expect(open()).rejects.toThrow("NOT FOUND");
  });
});

it("counts /start/test as /start opening only from the page that renders", async () => {
  access.mockResolvedValue({ open: true, parentId: null });
  const page = (await start()) as ReactElement<{ children: ReactElement[] }>;
  expect(isValidElement(page)).toBe(true);
  expect(page.props.children.some((child) => isValidElement(child) && child.type === StartTestVisit)).toBe(true);
});

it.each([["3-6", 8], ["3-8", undefined]])("reads closed grade links against the server's current %s range", async (setting, waitlistGrade) => {
  access.mockResolvedValue({ open: true, parentId: null });
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", setting);
  const page = (await start({ "waitlist-grade": "8" })) as ReactElement<{ children: ReactElement<{ waitlistGrade?: number }>[] }>;
  expect(page.props.children[1].props.waitlistGrade).toBe(waitlistGrade);
});
