import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAYA_NOTICE, MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { MAYA_NOTICE_ARCHIVE } from "@/lib/maya-notice-archive";
import { safeNext } from "@/lib/sign-in-link";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const BOOK = "33333333-3333-4333-8333-333333333333";
const state = vi.hoisted(() => ({ agreement: "none" as "none" | "yes" | "fail" | "plan_start" | "carried_over", planOpen: true, signedIn: true, waiting: [] as string[] | null, to: "" }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/plan-access", () => ({ familyPlanAccess: async () => ({ open: state.planOpen, reason: state.planOpen ? "open" : "ended" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/maya-notice", redirect: (to: string) => { state.to = to; throw new Error("redirect"); }, useRouter: () => ({}) }));
vi.mock("@/lib/supabase-auth", () => ({
  parentId: async () => (state.signedIn ? PARENT : null),
  adminClient: () => ({ rpc: async () => (state.waiting ? { data: state.waiting, error: null } : { data: null, error: { message: "down" } }) }),
  sessionClient: async () => ({
    from: (table: string) => {
      const answer = () => {
        if (table !== "maya_notice_acceptances") return { data: table === "children" ? [{ id: CHILD, first_name: "Mia", grade: 3 }, { id: BOOK, first_name: "Leo", grade: 2 }] : { postal: null, time_zone: "America/Vancouver" }, error: null };
        if (state.agreement === "fail") return { data: null, error: { message: "down" } };
        return { data: state.agreement !== "none" ? { basis: state.agreement === "yes" ? "agreed" : state.agreement, parent_id: PARENT, notice_version: MAYA_NOTICE_VERSION, accepted_by: state.agreement === "carried_over" ? null : PARENT, accepted_at: "2026-11-05T12:00:00Z" } : null, error: null };
      };
      const query = { select: () => query, eq: () => query, order: () => query, maybeSingle: async () => answer(), then: (done: (value: unknown) => void) => done(answer()) };
      return query;
    },
  }),
}));

const { default: Page } = await import("@/app/(product)/account/maya-notice/page");
const render = async (query: Record<string, string> = {}) => renderToStaticMarkup(createElement("div", null,
  await Page({ params: Promise.resolve({}), searchParams: Promise.resolve(query) } as never)));
const decline = (html: string) => html.match(/<form action="\/api\/desk\/open" method="post">(?:(?!<\/form>).)*name="maya" value="later"(?:(?!<\/form>).)*<\/form>/)?.[0] ?? null;

describe("the Maya notice page", () => {
  beforeEach(() => { state.agreement = "none"; state.planOpen = true; state.signedIn = true; state.waiting = []; });

  it("offers I agree and the way to open the desk without Maya, keeping where the parent was going", async () => {
    const html = await render({ child: CHILD, w: BOOK, p: "3", from: "qr" });
    expect(html).toContain(">I agree</button>");
    expect(html).toContain(`<input type="hidden" name="parent" value="${PARENT}"/>`);
    const form = decline(html)!;
    for (const value of [CHILD, BOOK, "3", "qr"]) expect(form).toContain(`value="${value}"`);
  });

  it("keeps the way out when the agreement cannot be read: the decline form still says maya=later", async () => {
    state.agreement = "fail";
    const html = await render({ child: CHILD });
    expect(html).toContain("We cannot check whether you agreed.");
    expect(decline(html)).toContain(`value="${CHILD}"`);
    expect(html).toContain(">I agree</button>");
  });

  it("offers Not now from Settings, with or without a read failure", async () => {
    for (const agreement of ["none", "fail"] as const) {
      state.agreement = agreement;
      const html = await render();
      expect(html).toContain("Not now");
      expect(decline(html)).toBeNull();
    }
  });

  it("does not ask again once the family agreed, and its desk button does not turn Maya off", async () => {
    state.agreement = "yes";
    const html = await render({ child: CHILD });
    expect(html).toContain("You agreed on");
    expect(html).not.toContain(">I agree</button>");
    expect(html).toContain("Open the desk");
    expect(html).not.toContain('name="maya"');
  });

  it("says how a parent agreed by starting a plan", async () => {
    state.agreement = "plan_start";
    expect(await render()).toMatch(/You agreed on [A-Z][a-z]+ \d+, 2026, when you chose to start your plan\./);
  });

  it.each([{}, { saved: "1" }])("never tells a carried-over family that they agreed (%j)", async (query) => {
    state.agreement = "carried_over";
    const html = (await render(query as Record<string, string>)).replace(/&#x27;/g, "'");
    expect(html).toContain("Maya is on because your family is on a plan.");
    expect(html).toContain("it is off until you turn it on");
    expect(html).toContain('To turn Maya off, email <a href="mailto:');
    expect(html).not.toMatch(/You agreed on|We saved your answer|must read this and agree|I agree<\/button>/);
    for (const part of MAYA_NOTICE) expect(html).toContain(part.title.replace(/&#x27;/g, "'"));
    state.planOpen = false;
    expect(await render()).toContain("Maya is on only while your family is on a plan.");
  });

  it("confirms the saved answer and promises no access to chat", async () => {
    state.agreement = "yes";
    const html = await render({ saved: "1" });
    expect(html).toContain("We saved your answer.");
    expect(html).toContain("This does not open chat with Maya by itself.");
    expect(html.replace(/&#x27;/g, "'")).toContain("Chat with Maya opens when your family's plan starts.");
    expect(html).not.toMatch(/in\s+stages/);
    expect(html).not.toMatch(/Maya is on|can chat with Maya/);
  });

  it("shows direct memory controls for eligible children only after one family agreement", async () => {
    const before = await render();
    expect(before).toContain("Memory is on by default");
    expect(before).not.toContain("/account/notes/");
    state.agreement = "yes";
    for (const html of [await render(), await render({ saved: "1" })]) {
      expect(html).toContain(`href="/account/notes/${CHILD}#memory-heading"`);
      expect(html).toContain("Manage memory for Mia");
      expect(html).not.toContain("Manage memory for Leo");
    }
  });

  it("keeps showing the version that an older plan page named, without asking for anything", async () => {
    const archive = MAYA_NOTICE_ARCHIVE as Record<string, typeof MAYA_NOTICE>;
    archive["2026-12-01"] = [{ title: "Old title", text: "Old text" }];
    try {
      const html = await render({ version: "2026-12-01" });
      expect(html).toContain("This is an earlier notice, from December 1, 2026.");
      expect(html).toContain("Old text");
      expect(html).toContain('href="/account/maya-notice"');
      expect(html).not.toMatch(/I agree<\/button>|You agreed on/);
      expect(html).not.toContain(MAYA_NOTICE[0].text.slice(0, 40));
    } finally { delete archive["2026-12-01"]; }
    expect(await render({ version: MAYA_NOTICE_VERSION })).toContain(">I agree</button>");
  });

  it("keeps the version a plan page named through sign-in, and nothing that is not a notice", async () => {
    const archive = MAYA_NOTICE_ARCHIVE as Record<string, typeof MAYA_NOTICE>;
    archive["2026-12-01"] = [{ title: "Old title", text: "Old text" }];
    state.signedIn = false;
    try {
      for (const [version, next] of [["2026-12-01", "/account/maya-notice?version=2026-12-01"], [MAYA_NOTICE_VERSION, `/account/maya-notice?version=${MAYA_NOTICE_VERSION}`],
        ["2020-01-01", "/account/maya-notice"], ["//evil.example", "/account/maya-notice"], ["constructor", "/account/maya-notice"], [undefined, "/account/maya-notice"]] as const) {
        await expect(render(version ? { version } : {})).rejects.toThrow("redirect");
        const url = new URL(state.to, "https://unica.test");
        expect(url.pathname).toBe("/sign-in");
        expect(safeNext(url.searchParams.get("next"))).toBe(next);
      }
    } finally { delete archive["2026-12-01"]; }
  });

  it("lets a carried-over parent agree when another child's plan waits for it, also when we cannot check", async () => {
    state.agreement = "carried_over";
    for (const waiting of [["card"], null]) {
      state.waiting = waiting;
      expect(await render()).toContain(">I agree</button>");
    }
  });

  it("tells the carry-over step which notice is live", async () => {
    const { GET } = await import("@/app/api/account/maya-notice/route");
    const answer = GET();
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.json()).toEqual({ version: MAYA_NOTICE_VERSION, carriedOver: true });
  });

  it("says what a withdrawal does to a chat already open", async () => {
    expect(await render()).toContain("A chat already open can continue until it ends, at most 10 minutes.");
  });
});
