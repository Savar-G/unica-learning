import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAYA_NOTICE_VERSION, mayaNotice } from "@/lib/maya-notice";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { memoryNoticeStore } from "@/lib/maya-notice-memory";
import { noticeStore } from "@/lib/maya-notice-store";

const PARENT = "11111111-1111-4111-8111-111111111111";
const FORGED = "99999999-9999-4999-8999-999999999999";
const CHILD = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({ parent: null as string | null, cookie: undefined as string | undefined, notice: null as unknown, signingIn: null as Promise<void> | null }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (state.cookie ? { value: state.cookie } : undefined) }) }));
vi.mock("@/lib/supabase-auth", () => ({ sessionClient: async () => ({}), parentId: async () => { await state.signingIn; return state.parent; }, adminClient: () => null }));
vi.mock("@/lib/maya-notice-server", () => ({ serverMayaNotice: () => state.notice }));

const { POST } = await import("@/app/api/account/maya-notice/route");
const { lockCookie } = await import("@/lib/desk");

const post = (fields: Record<string, string | null>, origin = "http://localhost") => {
  const body = new FormData();
  for (const [k, v] of Object.entries({ parent: PARENT, ...fields })) if (v !== null) body.set(k, v);
  return POST(new Request("http://localhost/api/account/maya-notice", { method: "POST", headers: { origin }, body }));
};

describe("POST /api/account/maya-notice", () => {
  let store: ReturnType<typeof memoryNoticeStore>;
  beforeEach(() => {
    store = memoryNoticeStore();
    state.parent = PARENT;
    state.cookie = undefined;
    state.signingIn = null;
    state.notice = mayaNotice(store);
  });

  it.each([["another parent's page", FORGED], ["a page from before the form named its parent", null], ["an empty name", ""]])("saves nothing from %s, and says so", async (_, parent) => {
    const res = await post({ version: MAYA_NOTICE_VERSION, parent });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/account/maya-notice?error=1");
    expect(store.rows()).toEqual([]);
  });

  it("saves the signed-in parent as who agreed, and ignores any other id in the form", async () => {
    const res = await post({ version: MAYA_NOTICE_VERSION, accepted_by: FORGED });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/account/maya-notice?saved=1");
    expect(store.rows()).toMatchObject([{ parentId: PARENT, acceptedBy: PARENT, version: MAYA_NOTICE_VERSION }]);
  });

  it("keeps the sheet help notice through consent", async () => {
    const sheetHelp = "5f5f5f5f-5f5f-4555-8555-5f5f5f5f5f5f";
    const res = await post({ version: MAYA_NOTICE_VERSION, child: CHILD, sheetHelp });
    const to = new URL(res.headers.get("location")!);
    expect(Object.fromEntries(to.searchParams)).toEqual({ child: CHILD, sheetHelp, saved: "1" });
  });

  it("keeps where the parent was going, so the desk opens next", async () => {
    const res = await post({ version: MAYA_NOTICE_VERSION, child: CHILD, p: "3", from: "qr" });
    const to = new URL(res.headers.get("location")!);
    expect(Object.fromEntries(to.searchParams)).toEqual({ child: CHILD, p: "3", from: "qr", saved: "1" });
  });

  it("refuses a device with an open desk: a child must not agree", async () => {
    state.cookie = lockCookie(PARENT, CHILD);
    const res = await post({ version: MAYA_NOTICE_VERSION });
    expect(res.status).toBe(423);
    expect(store.rows()).toEqual([]);
  });

  it("lets the parent agree with another parent's desk cookie on a shared device, as the proxy does (B9)", async () => {
    state.cookie = lockCookie(FORGED, CHILD);
    const res = await post({ version: MAYA_NOTICE_VERSION });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("saved=1");
    expect(store.rows()).toMatchObject([{ parentId: PARENT, acceptedBy: PARENT }]);
  });

  it("refuses another site and a signed-out visitor", async () => {
    expect((await post({ version: MAYA_NOTICE_VERSION }, "https://other.example")).status).toBe(403);
    state.parent = null;
    const res = await post({ version: MAYA_NOTICE_VERSION });
    expect(res.headers.get("location")).toContain("/sign-in");
    expect(store.rows()).toEqual([]);
  });

  it("saves nothing from an older screen, and asks the parent to read again", async () => {
    const res = await post({ version: "2020-01-01" });
    expect(res.headers.get("location")).toContain("changed=1");
    expect(store.rows()).toEqual([]);
  });

  it("says so when the save fails or the secret key is missing", async () => {
    store.fail(true);
    expect((await post({ version: MAYA_NOTICE_VERSION })).headers.get("location")).toContain("error=1");
    state.notice = null;
    expect((await post({ version: MAYA_NOTICE_VERSION })).headers.get("location")).toContain("error=1");
  });
});

describe("I agree on a slow request", () => {
  const PRESSED = Date.parse("2026-12-22T10:00:00Z"), ASKED = PRESSED + 60_000, SAVED = PRESSED + 120_000;
  beforeEach(() => { vi.useFakeTimers({ now: PRESSED }); state.parent = PARENT; state.cookie = undefined; });
  afterEach(() => { vi.useRealTimers(); state.signingIn = null; });

  async function agreeSlowly(whileWaiting: () => void) {
    let signIn = () => {};
    state.signingIn = new Promise((done) => { signIn = done; });
    const answer = post({ version: MAYA_NOTICE_VERSION });
    vi.setSystemTime(ASKED);
    whileWaiting();
    vi.setSystemTime(SAVED);
    signIn();
    return (await answer).headers.get("location");
  }

  it("saves the moment the request arrived, before it waits for the sign-in", async () => {
    const saves: Record<string, unknown>[] = [];
    state.notice = mayaNotice(noticeStore(createClient<Database>("https://test.invalid", "test", { global: { fetch: async (_, init) => {
      saves.push(JSON.parse(String(init?.body)));
      return Response.json("saved");
    } } })));
    expect(await agreeSlowly(() => {})).toContain("saved=1");
    expect(saves).toEqual([{ p_parent: PARENT, p_version: MAYA_NOTICE_VERSION, p_by: PARENT, p_basis: "agreed", p_accepted_at: new Date(PRESSED).toISOString() }]);
  });

  it("does not turn Maya back on when the parent asked to turn it off after the press, whichever is recorded first", async () => {
    for (const recorded of ["before the save", "after the save"]) {
      const store = memoryNoticeStore();
      state.notice = mayaNotice(store);
      vi.setSystemTime(PRESSED);
      const to = await agreeSlowly(() => { if (recorded === "before the save") store.withdraw(PARENT, new Date(ASKED)); });
      expect(to).toContain(recorded === "before the save" ? "error=1" : "saved=1");
      if (recorded === "after the save") store.withdraw(PARENT, new Date(ASKED));
      store.carryOver(PARENT, MAYA_NOTICE_VERSION);
      expect(store.rows(), recorded).toEqual([]);
    }
  });

  it("says the answer was not saved when the database answers that a later withdrawal counts", async () => {
    state.notice = mayaNotice(noticeStore(createClient<Database>("https://test.invalid", "test", { global: { fetch: async () => Response.json("withdrawn") } })));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await agreeSlowly(() => {})).toContain("error=1");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
