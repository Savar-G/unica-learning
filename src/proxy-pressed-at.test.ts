import { readdirSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAYA_NOTICE_VERSION, mayaNotice } from "@/lib/maya-notice";
import { memoryNoticeStore } from "@/lib/maya-notice-memory";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CARD = "22222222-2222-4222-8222-222222222222";
const NOTICE = "33333333-3333-4333-8333-333333333333";
const TOKEN = "a".repeat(64);
const ORIGIN = "https://example.invalid";
const PRESSED = Date.parse("2026-12-22T10:00:00Z"), CHECK_MS = 2_650, ASKED = PRESSED + 1_000;
const f = vi.hoisted(() => ({
  notice: null as unknown, refresh: false, wait: (async () => {}) as (step: "claims" | "deletion" | "session") => Promise<void>,
  restart: vi.fn(), pause: vi.fn(), quote: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => null, sessionClient: async () => ({}), parentId: async () => { await f.wait("session"); return PARENT; } }));
vi.mock("@/lib/parent-dashboard-access", () => ({ planManagementAccess: async () => true }));
vi.mock("@/lib/maya-notice-server", () => ({ serverMayaNotice: () => f.notice }));
vi.mock("@/lib/plan-controls-server", () => ({ livePauses: () => ({ store: { context: async () => null } }), restartFamilyPlan: f.restart }));
vi.mock("@/lib/plan-pause", async (original) => ({ ...await original<typeof import("@/lib/plan-pause")>(), confirmPause: f.pause, previewPause: f.quote }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, { cookies }: { cookies: { setAll(list: { name: string; value: string; options: object }[], headers: Record<string, string>): void } }) => ({
    auth: { getClaims: async () => {
      await f.wait("claims");
      if (f.refresh) cookies.setAll([{ name: "synthetic-session", value: "renewed", options: {} }], {});
      return { data: { claims: { sub: PARENT } }, error: null };
    } },
    rpc: async () => { await f.wait("deletion"); return { data: null, error: null }; },
  }),
}));

const { proxy, config } = await import("./proxy");
const { POST: agree } = await import("@/app/api/account/maya-notice/route");
const { POST: restart } = await import("@/app/api/account/plan/restart/route");
const { POST: pause } = await import("@/app/api/account/plan/pause/route");

async function through(request: Request, handler: (request: Request) => Promise<Response>) {
  const [passed, kept] = [new NextRequest(request.clone()), request];
  const answer = await proxy(passed);
  expect(answer.headers.get("x-middleware-next")).toBe("1");
  const headers = new Headers();
  for (const name of answer.headers.get("x-middleware-override-headers")!.split(",")) headers.set(name, answer.headers.get(`x-middleware-request-${name}`)!);
  return handler(new Request(kept.url, { method: "POST", headers, body: await kept.arrayBuffer() }));
}

const json = (path: string, body: object, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const agreement = (headers: Record<string, string> = {}) => {
  const body = new FormData();
  body.set("parent", PARENT);
  body.set("version", MAYA_NOTICE_VERSION);
  return new Request(`${ORIGIN}/api/account/maya-notice`, { method: "POST", headers: { origin: ORIGIN, ...headers }, body });
};
const confirm = (headers?: Record<string, string>) => json("/api/account/plan/restart", { card: CARD, action: "confirm", token: TOKEN, notice: NOTICE }, headers);

beforeEach(() => {
  vi.useFakeTimers({ now: PRESSED });
  f.refresh = false;
  f.wait = async () => {};
  f.restart.mockReset().mockResolvedValue({ ok: false, error: "stale" });
  f.pause.mockReset().mockResolvedValue({ ok: false, error: "stale" });
  f.quote.mockReset().mockResolvedValue({ ok: false, error: "stale" });
});
afterEach(() => { vi.useRealTimers(); });

const slow = (step: "claims" | "deletion", then = () => {}) => {
  f.wait = async (at) => {
    if (at !== step) return;
    then();
    vi.setSystemTime(PRESSED + CHECK_MS);
  };
};
const OLD = "2020-01-01T00:00:00.000Z", LATE = "2030-01-01T00:00:00.000Z";
const sent = [["no time from the browser", {}], ["an old time from the browser", { "x-unica-pressed-at": OLD }], ["a late time from the browser", { "X-Unica-Pressed-At": LATE }]] as [string, Record<string, string>][];

describe.each(["claims", "deletion"] as const)("a press that waits for the %s check of the proxy", (step) => {
  describe.each([false, true])("session refreshed: %s", (refresh) => {
    beforeEach(() => { f.refresh = refresh; });

    it.each(sent)("I agree does not undo a withdrawal that came later, with %s", async (_, headers) => {
      const store = memoryNoticeStore();
      f.notice = mayaNotice(store);
      slow(step, () => store.withdraw(PARENT, new Date(ASKED)));
      expect((await through(agreement(headers), agree)).headers.get("location")).toContain("error=1");
      expect(store.rows()).toEqual([]);
    });

    it.each(sent)("I agree and Confirm restart carry the time the request arrived, with %s", async (_, headers) => {
      const accept = vi.fn(async () => "saved");
      f.notice = { accept };
      slow(step);
      await through(agreement(headers), agree);
      expect(accept).toHaveBeenCalledWith(PARENT, PARENT, MAYA_NOTICE_VERSION, new Date(PRESSED));
      vi.setSystemTime(PRESSED);
      await through(confirm(headers), restart);
      expect(f.restart).toHaveBeenCalledWith(PARENT, CARD, TOKEN, { notice: NOTICE, at: new Date(PRESSED) });
    });

    it.each(sent)("a pause carries the time the request arrived, with %s", async (_, headers) => {
      slow(step);
      await through(json("/api/account/plan/pause", { card: CARD, action: "confirm", token: TOKEN, weeks: 2 }, headers), pause);
      expect(f.pause.mock.calls[0].slice(0, 5)).toEqual([PARENT, CARD, 2, TOKEN, PRESSED]);
    });
  });
});

it.each([["no", {}], ["an unreadable", { "x-unica-pressed-at": "soon" }]] as [string, Record<string, string>][])("a route that is reached with %s time uses its own arrival, before it waits for anything", async (_, headers) => {
  f.wait = async () => { vi.setSystemTime(PRESSED + CHECK_MS); };
  await restart(confirm(headers));
  expect(f.restart.mock.calls[0][3]).toEqual({ notice: NOTICE, at: new Date(PRESSED) });
});

const CHOICES = new Set(["accept", "startPlan", "restartFamilyPlan", "confirmPause", "previewPause", "savePlanRestartPress"]);
const CHOICE_SQL = new Set(["accept_maya_notice", "press_plan_restart", "claim_agreed_plan_start", "claim_plan_start"]);

function takesChoice(path: string, text: string): boolean {
  const visit = (node: ts.Node): boolean => {
    if (ts.isStringLiteralLike(node)) return CHOICE_SQL.has(node.text) || (CHOICES.has(node.text) && ts.isElementAccessExpression(node.parent));
    if (ts.isIdentifier(node)) return CHOICES.has(node.text) && !ts.isJsxAttribute(node.parent) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node);
    return ts.forEachChild(node, (child) => visit(child) || undefined) ?? false;
  };
  return visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
}

describe("every route that records a parent's choice, or starts, restarts or pauses a plan", () => {
  const files = (readdirSync("src/app", { recursive: true }) as string[]).map((path) => path.replaceAll("\\", "/"))
    .filter((path) => /\.tsx?$/.test(path) && !/\.(test|fixture)\./.test(path))
    .map((path) => ({ path: `src/app/${path}`, text: readFileSync(`src/app/${path}`, "utf8") }));
  const choices = files.filter(({ path, text }) => takesChoice(path, text));

  it("is known", () => {
    expect(choices.map(({ path }) => path).sort()).toEqual([
      "src/app/api/account/maya-notice/route.ts",
      "src/app/api/account/plan/pause/route.ts",
      "src/app/api/account/plan/restart/route.ts",
      "src/app/api/admin/cards/[id]/start/route.ts",
    ]);
  });

  it.each([
    "await serverMayaNotice()?.accept(parent, parent, version, new Date())",
    "await store.accept(parent, parent, version, new Date())",
    "await store.accept?.(parent, parent, version, new Date())",
    "await store\n  .accept (parent, parent, version, new Date())",
    'await store["accept"](parent, parent, version, new Date())',
    "const { accept: save } = store; await save(parent, parent, version, new Date())",
    "const { accept } = store; await accept(parent, parent, version, new Date())",
    "await plans.startPlan(client, input)",
    'import { startPlan as begin } from "@/lib/stripe"; await begin(client, input)',
    "await plans?.restartFamilyPlan(parent, card, token, { notice, at: new Date() })",
    "await pauses.confirmPause(parent, card, 2, token, Date.now(), seams)",
    'await db.rpc("accept_maya_notice", input)',
  ])("is recognised however it is written: %s", (text) => {
    expect(takesChoice("route.ts", text)).toBe(true);
  });

  it.each([
    'request.headers.get("accept")', 'fetch(url, { headers: { accept: "text/html" } })', "<input accept={types} />", "<p>If you accept cookies</p>",
  ])("is not confused with other uses of the word: %s", (text) => {
    expect(takesChoice("page.tsx", text)).toBe(false);
  });

  it.each(choices)("takes the time from the proxy as its first act: $path", ({ path, text }) => {
    expect(text).toMatch(/export async function POST\([^\n]*\) \{\n {2}const \w+ = \+?pressedAt\(request\);\n/);
    expect(text).not.toMatch(/Date\.now\(|new Date\(\)/);
    const url = path.replace(/^src\/app/, "").replace(/\/route\.ts$/, "").replace("[id]", CARD);
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }), "the proxy runs before it").toBe(true);
  });

  it("is stamped before the proxy waits for anything", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).toMatch(/export async function proxy\(request: NextRequest\) \{\n {2}stampPress\(request\.headers\);\n/);
  });
});
