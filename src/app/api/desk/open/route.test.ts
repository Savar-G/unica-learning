import { beforeEach, describe, expect, it, vi } from "vitest";

// Opening the desk (#301) and the Maya notice (#529), through the route's POST export. A family with Maya open reads the
// notice on the parent's side, before the device becomes the child's desk.

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const NOTICE = "5f5f5f5f-5f5f-4555-8555-5f5f5f5f5f5f";
const BOOK = "33333333-3333-4333-8333-333333333333";
const state = vi.hoisted(() => ({ due: false, cookie: undefined as string | undefined, pin: true as boolean | null }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (state.cookie ? { value: state.cookie } : undefined) }) }));
vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: CHILD } }) }) }) }) }),
  parentId: async () => PARENT,
}));
vi.mock("@/lib/sheet-help-server", () => ({
  sheetHelpCall: async (parent: string, id: string) => parent === PARENT && id === NOTICE
    ? { id, child_id: CHILD, workbook_id: BOOK, page_number: 7, question_number: 2 } : null,
}));
vi.mock("@/lib/parent-pin-server", () => ({ pinIsSet: async () => state.pin }));
vi.mock("@/lib/maya-notice-server", () => ({ mayaNoticeDue: async () => state.due }));

const { POST } = await import("@/app/api/desk/open/route");
const { DESK_COOKIE, lockCookie } = await import("@/lib/desk");

const post = (fields: Record<string, string>) => {
  const body = new FormData();
  body.set("child", CHILD);
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return POST(new Request("http://localhost/api/desk/open", { method: "POST", headers: { origin: "http://localhost" }, body }));
};
const opened = (res: Response) => (res.headers.get("set-cookie") ?? "").includes(`${DESK_COOKIE}=`);

describe("POST /api/desk/open with the Maya notice", () => {
  beforeEach(() => { state.due = false; state.cookie = undefined; state.pin = true; });

  it("opens the desk when no notice is due", async () => {
    const res = await post({});
    expect(new URL(res.headers.get("location")!).pathname).toBe("/tutor");
    expect(opened(res)).toBe(true);
  });

  it("sends the parent to the notice first, and does not make the device a desk", async () => {
    state.due = true;
    const res = await post({ w: BOOK, p: "3", from: "qr" });
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/account/maya-notice");
    expect(Object.fromEntries(to.searchParams)).toEqual({ child: CHILD, w: BOOK, p: "3", from: "qr" });
    expect(opened(res)).toBe(false);
  });

  it("opens the failed sheet's exact workbook question after consent", async () => {
    state.due = true;
    const first = await post({ sheetHelp: NOTICE });
    expect(first.headers.get("location")).toContain(`/account/maya-notice?child=${CHILD}&sheetHelp=${NOTICE}`);
    expect(opened(first)).toBe(false);

    state.due = false;
    const next = await post({ sheetHelp: NOTICE, w: CHILD, p: "99" });
    expect(next.headers.get("location")).toBe(`http://localhost/tutor?w=${BOOK}&p=7&q=2`);
    expect(opened(next)).toBe(true);
  });

  it("refuses a sheet notice that cannot be read for the signed-in parent", async () => {
    const res = await post({ sheetHelp: BOOK });
    expect(res.headers.get("location")).toBe("http://localhost/account");
    expect(opened(res)).toBe(false);
  });

  it("opens the desk without Maya when the parent chooses that", async () => {
    state.due = true;
    const res = await post({ maya: "later" });
    expect(new URL(res.headers.get("location")!).pathname).toBe("/tutor");
    expect(opened(res)).toBe(true);
  });

  it("asks for the PIN before the notice", async () => {
    state.due = true;
    state.pin = false;
    expect((await post({})).headers.get("location")).toContain("/account/pin");
  });

  it("asks for the notice when only another parent's desk cookie is on the device", async () => {
    state.due = true;
    state.cookie = lockCookie("44444444-4444-4444-8444-444444444444", CHILD);
    const res = await post({});
    expect(new URL(res.headers.get("location")!).pathname).toBe("/account/maya-notice");
    expect(opened(res)).toBe(false);
  });

  it("does not stop an open desk for the notice", async () => {
    state.due = true;
    state.cookie = lockCookie(PARENT, CHILD);
    expect(new URL((await post({})).headers.get("location")!).pathname).toBe("/tutor");
  });
});
