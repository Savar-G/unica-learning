import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import WorkbookAnswers from "./page";
import { deskGate } from "@/lib/desk";
const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", BOOK = "33333333-3333-4333-8333-333333333333";
const state = vi.hoisted(() => ({ parent: "11111111-1111-4111-8111-111111111111" as string | null, open: true, read: vi.fn(), source: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/workbooks/sample-child/answers/sample-workbook", redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/supabase-auth", () => ({ sessionClient: async () => ({}), parentId: async () => state.parent }));
vi.mock("@/lib/parent-dashboard-access", () => ({ parentDashboardAccess: async () => state.open }));
vi.mock("@/lib/parent-workbook-answers-server", () => ({ parentWorkbookAnswerSource: state.source }));
vi.mock("@/lib/parent-workbook-answers", async (original) => ({ ...await original<object>(), readParentWorkbookAnswers: state.read }));
const page = () => WorkbookAnswers({ params: Promise.resolve({ child: CHILD, workbook: BOOK }) } as never);
beforeEach(() => { vi.clearAllMocks(); state.parent = PARENT; state.open = true; state.source.mockReturnValue({}); });
it("checks sign-in and release access on this direct route before it reads any answers", async () => {
  state.parent = null; await expect(page()).rejects.toThrow("REDIRECT /sign-in");
  state.parent = PARENT; state.open = false; await expect(page()).rejects.toThrow("NOT_FOUND");
  expect(state.source).not.toHaveBeenCalled(); expect(state.read).not.toHaveBeenCalled();
});
it("passes the signed-in parent, child and workbook to the gated reader and refuses an unavailable key", async () => {
  state.read.mockResolvedValue(null);
  await expect(page()).rejects.toThrow("NOT_FOUND");
  expect(state.read).toHaveBeenCalledWith(expect.anything(), { parentId: PARENT, childId: CHILD, workbookId: BOOK }, expect.any(Number));
});
it("shows only the delivered answer projection and keeps the desk lock on the whole path", async () => {
  state.read.mockResolvedValue({ childId: CHILD, childName: "Leah", workbookId: BOOK, number: 1, pages: [{ number: 4, dayLabel: "Day 1", questions: [{ number: 2, kind: "fixed", answers: [{ part: 1, value: "42", alternatives: [] }], hasOpenWork: false }] }] });
  const html = renderToStaticMarkup(await page());
  expect(html).toContain("Question 2"); expect(html).toContain("42");
  expect(html).not.toMatch(/Download PDF|<img|package|PRIVATE/);
  expect(deskGate(`/account/workbooks/${CHILD}/answers/${BOOK}`, `${PARENT}.${CHILD}`, PARENT)).toBe("to-desk");
});
it("filters the key to one day from the address, and ignores a day the key does not have", async () => {
  const question = { number: 1, kind: "fixed", answers: [{ part: 1, value: "7", alternatives: [] }], hasOpenWork: false };
  state.read.mockResolvedValue({ childId: CHILD, childName: "Leah", workbookId: BOOK, number: 1, pages: [{ number: 4, dayLabel: "Day 1", questions: [question] }, { number: 12, dayLabel: "Day 2", questions: [question] }] });
  const day = (value?: string | string[]) => WorkbookAnswers({ params: Promise.resolve({ child: CHILD, workbook: BOOK }), searchParams: Promise.resolve({ day: value }) });
  const one = renderToStaticMarkup(await day("Day 2"));
  expect(one).toContain("Day 2 · Page 12"); expect(one).not.toContain("Day 1 · Page 4");
  expect(one).toContain(`aria-current="page" href="/account/workbooks/${CHILD}/answers/${BOOK}?day=Day%202"`);
  for (const value of [undefined, "", "Day 9", ["Day 1", "Day 1"], ["Day 1", "Day 2"]]) {
    const all = renderToStaticMarkup(await day(value));
    expect(state.read.mock.lastCall?.[1].day).toBe(typeof value === "string" ? value : undefined);
    expect(all).toContain("Day 1 · Page 4"); expect(all).toContain("Day 2 · Page 12");
    expect(all).toContain(`aria-current="page" href="/account/workbooks/${CHILD}/answers/${BOOK}">All days</a>`);
  }
});
it("keeps the full day navigation when the reader returns only the selected pages", async () => {
  state.read.mockResolvedValue({ childId: CHILD, childName: "Leah", workbookId: BOOK, number: 1, days: ["Day 1", "Extra practice", "Day 3"],
    pages: [{ number: 12, dayLabel: "Extra practice", questions: [{ number: 4, kind: "unavailable", answers: [], hasOpenWork: false }] }] });
  const html = renderToStaticMarkup(await WorkbookAnswers({ params: Promise.resolve({ child: CHILD, workbook: BOOK }), searchParams: Promise.resolve({ day: "Extra practice" }) }));
  expect(state.read.mock.lastCall?.[1].day).toBe("Extra practice");
  expect(html).toContain(`aria-current="page" href="/account/workbooks/${CHILD}/answers/${BOOK}?day=Extra%20practice"`);
  expect(html).toMatch(/All days<.*Day 1<.*Extra practice<.*Day 3</);
  expect(html).toContain("Extra practice · Page 12");
  expect(html).toContain("The answer is not available for this question.");
});
