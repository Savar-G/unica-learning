import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { access, reportAccount, reportChildChoices } = vi.hoisted(() => ({
  access: vi.fn<typeof import("@/lib/assessment-v2-attempt/access-server").assessmentV2Access>(),
  reportAccount: vi.fn<typeof import("@/lib/assessment-v2-attempt/server").reportAccount>(),
  reportChildChoices: vi.fn<typeof import("@/lib/assessment-v2-attempt/server").reportChildChoices>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
vi.mock("@/lib/account-server", () => ({ isPhone: () => false }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("@/lib/assessment-v2-attempt/server", () => ({ reportAccount, reportChildChoices, assessmentV2ServerDeps: () => null }));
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
  reportAccount.mockReset().mockResolvedValue(null);
  reportChildChoices.mockReset().mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe.each(pages)("%s", (_path, open) => {
  it.each(["on", "test-only", "off"])("keeps the 404 when the switch, not a pause, closes v2 (%s)", async (value) => {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
    await expect(open()).rejects.toThrow("NOT FOUND");
  });
});

it.each(["on", "test-only", "off"])("sends direct new entry to signup during the pause (%s)", async (mode) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", mode);
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-09T18:00:00Z");
  access.mockResolvedValue({ open: true, parentId: null });
  await expect(start({ utm_source: "flyer", referral: "U-SOURCE1", token: "never-forward" }))
    .rejects.toThrow(/^REDIRECT \/start\?utm_source=flyer&referral=U-SOURCE1$/);
  expect(access).not.toHaveBeenCalled();
});

it("leaves the existing guest resume page on the v2 engine during the pause", async () => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-09T18:00:00Z");
  access.mockResolvedValue({ open: true, parentId: null });
  const page = await resume();
  expect(isValidElement(page) && page.props).toMatchObject({ mode: "resume", opening: { kind: "tab" } });
});

it("counts /start/test as /start opening only from the page that renders", async () => {
  access.mockResolvedValue({ open: true, parentId: null });
  const page = (await start()) as ReactElement<{ children: ReactElement[] }>;
  expect(isValidElement(page)).toBe(true);
  expect(page.props.children.some((child) => isValidElement(child) && child.type === StartTestVisit)).toBe(true);
  expect(reportChildChoices).not.toHaveBeenCalled();
});

it.each([undefined, 7])("loads the signed-in account's child choices at start (direct waitlist: %s)", async (grade) => {
  const account = { parentId: "parent-1", email: "parent@example.com" };
  const children = [{ id: "child-1", firstName: "Alex", grade: 5, createdAt: "2026-09-08T12:00:00Z", unavailable: false }];
  access.mockResolvedValue({ open: true, parentId: account.parentId });
  reportAccount.mockResolvedValueOnce(account);
  reportChildChoices.mockResolvedValueOnce(children);
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6");
  const page = (await start(grade ? { "waitlist-grade": String(grade) } : {})) as ReactElement<{ children: ReactElement[] }>;
  expect(reportChildChoices).toHaveBeenCalledExactlyOnceWith(account.parentId);
  expect(page.props.children[1].props).toMatchObject({ account, childChoices: children, waitlistGrade: grade });
});

it("keeps the signed-in start form available when the child lookup RPC fails", async () => {
  const account = { parentId: "parent-1", email: "parent@example.com" };
  access.mockResolvedValue({ open: true, parentId: account.parentId });
  reportAccount.mockResolvedValueOnce(account);
  reportChildChoices.mockRejectedValueOnce(new Error("assessment v2 start: account children could not be read"));
  const page = (await start()) as ReactElement<{ children: ReactElement[] }>;
  expect(page.props.children[1].props).toMatchObject({ account, childChoices: undefined });
});

describe.each([7, 8])("direct waitlist URL for Grade %i", (grade) => {
  it.each([["3-6", true], ["3-8", false]] as const)("checks the server's current %s range", async (setting, closed) => {
    access.mockResolvedValue({ open: true, parentId: null });
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", setting);
    const page = (await start({ "waitlist-grade": String(grade) })) as ReactElement<{ children: ReactElement<{ waitlistGrade?: number }>[] }>;
    expect(page.props.children[1].props.waitlistGrade).toBe(closed ? grade : undefined);
  });
});
