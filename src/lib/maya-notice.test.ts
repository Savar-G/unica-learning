import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { MAYA_NOTICE, MAYA_NOTICE_VERSION, callNeedsNotice, mayaNotice, noticeDue, type NoticeStore } from "@/lib/maya-notice";
import { MAYA_NOTICE_ARCHIVE, noticeShown } from "@/lib/maya-notice-archive";
import { memoryNoticeStore } from "@/lib/maya-notice-memory";
import { noticeStore } from "@/lib/maya-notice-store";

const PARENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";

function supabaseStore(): NoticeStore {
  const rows: Record<string, string>[] = [];
  const db = createClient<Database>("https://test.invalid", "test", { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "POST") {
      if (!url.pathname.endsWith("/rpc/accept_maya_notice")) return Response.json({ message: "unexpected write" }, { status: 400 });
      const p = JSON.parse(String(init.body)) as Record<string, string>;
      if (!rows.some((r) => r.parent_id === p.p_parent && r.notice_version === p.p_version)) {
        rows.push({ parent_id: p.p_parent, notice_version: p.p_version, accepted_by: p.p_by, accepted_at: p.p_accepted_at ?? "2026-11-05T12:00:00+00:00", basis: p.p_basis ?? "agreed" });
      }
      return Response.json("saved");
    }
    const parent = url.searchParams.get("parent_id")?.replace("eq.", "");
    const version = url.searchParams.get("notice_version")?.replace("eq.", "");
    return Response.json(rows.filter((r) => r.parent_id === parent && r.notice_version === version));
  } } });
  return noticeStore(db);
}

describe.each([["memory", () => memoryNoticeStore()], ["supabase", supabaseStore]] as const)("the Maya notice on the %s store", (_name, makeStore) => {
  it("has no agreement until a parent agrees, and then saves who and which version", async () => {
    const store = makeStore();
    const notice = mayaNotice(store);
    expect(await notice.accepted(PARENT)).toBe(false);
    expect(await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION)).toBe("saved");
    expect(await notice.accepted(PARENT)).toBe(true);
    expect(await notice.acceptance(PARENT)).toMatchObject({ parentId: PARENT, acceptedBy: PARENT, version: MAYA_NOTICE_VERSION, acceptedAt: expect.any(String), basis: "agreed" });
  });

  it("keeps one family's agreement from covering another", async () => {
    const notice = mayaNotice(makeStore());
    await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION);
    expect(await notice.accepted(OTHER)).toBe(false);
  });

  it("asks again when the notice changes: an older agreement does not cover a new version", async () => {
    const store = makeStore();
    await mayaNotice(store, "v1").accept(PARENT, PARENT, "v1");
    expect(await mayaNotice(store, "v1").accepted(PARENT)).toBe(true);
    expect(await mayaNotice(store, "v2").accepted(PARENT)).toBe(false);
  });

  it("saves nothing from a screen that shows an older version or none", async () => {
    const notice = mayaNotice(makeStore(), "v2");
    expect(await notice.accept(PARENT, PARENT, "v1")).toBe("old_version");
    expect(await notice.accept(PARENT, PARENT, null)).toBe("old_version");
    expect(await notice.accepted(PARENT)).toBe(false);
  });

  it("keeps the first agreement when a parent agrees twice", async () => {
    const store = makeStore();
    const notice = mayaNotice(store);
    await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION);
    const first = await notice.acceptance(PARENT);
    expect(await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION)).toBe("saved");
    expect(await notice.acceptance(PARENT)).toEqual(first);
  });
});

describe("a family kept on Maya because of its plan", () => {
  it("can use Maya and is not asked again, but is never stored as an agreement", async () => {
    const store = memoryNoticeStore();
    store.carryOver(PARENT, MAYA_NOTICE_VERSION);
    const notice = mayaNotice(store);
    expect(await notice.accepted(PARENT)).toBe(true);
    expect(await noticeDue(PARENT, notice, async () => true)).toBe(false);
    expect(await notice.acceptance(PARENT)).toMatchObject({ basis: "carried_over", acceptedBy: null });
    await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION);
    expect(await notice.acceptance(PARENT)).toMatchObject({ basis: "agreed", acceptedBy: PARENT });
  });

  it("stays off after a withdrawal", async () => {
    const store = memoryNoticeStore();
    store.withdraw(PARENT);
    store.carryOver(PARENT, MAYA_NOTICE_VERSION);
    expect(await mayaNotice(store).accepted(PARENT)).toBe(false);
  });
});

describe("which calls need the notice", () => {
  it("exempts only an admin test call, so a later kind is closed", () => {
    expect(callNeedsNotice("admin_test")).toBe(false);
    for (const kind of ["chat", "family", "demo", ""]) expect(callNeedsNotice(kind)).toBe(true);
  });
});

describe("when a family sees the notice", () => {
  const open = (value: boolean) => vi.fn(async () => value);

  it("shows it when Maya is open and the family has not agreed", async () => {
    expect(await noticeDue(PARENT, mayaNotice(memoryNoticeStore()), open(true))).toBe(true);
  });

  it("does not show it when Maya is closed to the family", async () => {
    expect(await noticeDue(PARENT, mayaNotice(memoryNoticeStore()), open(false))).toBe(false);
  });

  it("does not ask the plan check for a family that agreed", async () => {
    const notice = mayaNotice(memoryNoticeStore());
    await notice.accept(PARENT, PARENT, MAYA_NOTICE_VERSION);
    const check = open(true);
    expect(await noticeDue(PARENT, notice, check)).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it("shows nothing when a check fails, and the agreement check itself still fails closed", async () => {
    const store = memoryNoticeStore();
    store.fail(true);
    expect(await noticeDue(PARENT, mayaNotice(store), open(true))).toBe(false);
    await expect(mayaNotice(store).accepted(PARENT)).rejects.toThrow();
    store.fail(false);
    expect(await noticeDue(PARENT, mayaNotice(store), vi.fn(async () => { throw new Error("Stripe"); }))).toBe(false);
  });
});

describe("the notice text", () => {
  const text = MAYA_NOTICE.map((p) => `${p.title} ${p.text}`).join(" ");

  it("covers automatic memory for the family and how to opt out in the current notice", () => {
    expect(MAYA_NOTICE_VERSION).toBe("2026-12-20");
    expect(text).toContain("Memory is on by default");
    expect(text).toContain("Notes from Maya");
    expect(text).toContain("turn it off");
  });

  it("names no company: names stay in the privacy disclosure", () => {
    expect(text).not.toMatch(/openrouter|anthropic|claude|supabase|resend|livekit|assemblyai|inworld|stripe/i);
  });

  it("says Maya is an AI, what we keep, that no audio is saved, and the limits (D-336)", () => {
    expect(text).toMatch(/Maya is an AI, not a person/);
    expect(text).toMatch(/We keep each chat, a note about it and a learning record/);
    expect(text).toMatch(/We do not save any audio/);
    expect(text).toMatch(/60 messages a day/);
    expect(text).toMatch(/Chat and calls are for Grade 3 and up/);
    expect(text).toMatch(/A call lasts at most 10 minutes, and each child can talk with Maya for at most 30 minutes a week/);
  });

  it("says the chat can go to the AI after it ends, that other details can remain, and the recap's limit", () => {
    expect(text).toMatch(/After a chat ends, we can also send the chat to the AI company/);
    expect(text).toMatch(/other personal details your child typed can remain/);
    expect(text).toMatch(/up to 10 chats or calls across your family\. A recap can come late/);
    expect(text).toMatch(/stores our records/);
    expect(text).toMatch(/sends our email/);
  });
});

describe("the notice store on a database without the new columns", () => {
  const old = { parent_id: PARENT, notice_version: MAYA_NOTICE_VERSION, accepted_by: PARENT, accepted_at: "2026-12-21T12:00:00+00:00" };
  const missing = (body: Record<string, string>, status: number) => Response.json(body, { status });
  function database(answer: (request: { path: string; select: string | null; body: unknown }) => Response) {
    const seen: string[] = [];
    const db = createClient<Database>("https://test.invalid", "test", { db: { retry: false }, global: { fetch: async (input, init) => {
      const url = new URL(String(input)), select = url.searchParams.get("select");
      seen.push(`${init?.method ?? "GET"} ${url.pathname.split("/").at(-1)}${select ? ` ${select}` : ""}`);
      return answer({ path: url.pathname, select, body: init?.body ? JSON.parse(String(init.body)) : null });
    } } });
    return { store: noticeStore(db), seen };
  }

  it("reads an earlier agreement as one the parent made", async () => {
    const { store } = database(({ select }) => select?.includes("basis")
      ? missing({ code: "42703", message: "column maya_notice_acceptances.basis does not exist" }, 400) : Response.json([old]));
    expect(await store.read(PARENT, MAYA_NOTICE_VERSION)).toMatchObject({ acceptedBy: PARENT, basis: "agreed" });
  });

  it.each([["42703", "column maya_notice_acceptances.parent_id does not exist", 400], ["42501", "permission denied: basis", 403], ["57014", "canceling statement", 500]])(
    "does not mistake a real error for an old database: %s %s", async (code, message, status) => {
      const { store, seen } = database(() => missing({ code, message }, status));
      await expect(store.read(PARENT, MAYA_NOTICE_VERSION)).rejects.toThrow(message);
      expect(seen).toHaveLength(1);
    });

  it("saves I agree the old way, once, and only when the new function is missing", async () => {
    const written: unknown[] = [];
    const { store } = database(({ path, body }) => {
      if (path.endsWith("/rpc/accept_maya_notice")) return missing({ code: "PGRST202", message: "Could not find the function" }, 404);
      written.push(body);
      return written.length === 1 ? new Response(null, { status: 201 }) : missing({ code: "23505", message: "duplicate key" }, 409);
    });
    const row = { parentId: PARENT, version: MAYA_NOTICE_VERSION, acceptedBy: PARENT };
    expect([await store.save(row), await store.save(row)]).toEqual(["saved", "saved"]);
    expect(written[0]).toEqual({ parent_id: PARENT, notice_version: MAYA_NOTICE_VERSION, accepted_by: PARENT });
    const broken = database(() => missing({ code: "XX000", message: "broken" }, 500));
    await expect(broken.store.save(row)).rejects.toThrow("broken");
    expect(broken.seen).toEqual(["POST accept_maya_notice"]);
  });
});

describe("earlier notices", () => {
  const migrations = new URL("../../supabase/migrations/", import.meta.url);
  const inMemoryRule = new Set(readdirSync(migrations).filter((f) => f >= "20261220").flatMap((f) =>
    [...readFileSync(new URL(f, migrations), "utf8").matchAll(/p_notice (?:is distinct from|not in) \(?((?:'\d{4}-\d\d-\d\d',?)+)/g)].flatMap((m) => m[1].match(/\d{4}-\d\d-\d\d/g) ?? [])));

  it("keeps the exact text of every version that a plan page could have named", () => {
    expect([...inMemoryRule]).toContain("2026-12-20");
    for (const version of inMemoryRule) {
      if (version < MAYA_NOTICE_VERSION) expect(Object.keys(MAYA_NOTICE_ARCHIVE)).toContain(version);
    }
    const current = MAYA_NOTICE_ARCHIVE[MAYA_NOTICE_VERSION];
    if (current) expect(current).toEqual(MAYA_NOTICE);
  });

  it("shows an earlier version by name, and the current one for anything else", () => {
    for (const other of [undefined, MAYA_NOTICE_VERSION, "2020-01-01", "constructor", ["2026-12-20"]]) {
      expect(noticeShown(other)).toEqual({ version: MAYA_NOTICE_VERSION, text: MAYA_NOTICE, earlier: false });
    }
  });
});
