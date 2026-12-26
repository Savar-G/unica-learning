import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { lowerTablesClient, testOf, FROZEN_LEVELS, type LowerTables } from "./lower-placement.fixture";

vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, queue: vi.fn() }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => h.db }));
vi.mock("@/lib/first-pages-store", () => ({ queueFirstPages: h.queue, firstPagesCandidates: vi.fn(), firstPagesOfChild: vi.fn() }));
vi.mock("@/lib/workbook-ai", () => ({ workbookRunner: () => "mac" }));
const { firstPagesForReport, queueFirstPagesNow } = await import("./first-pages-server");

const world = (start: string, over: Partial<LowerTables> = {}) => lowerTablesClient({ ...over, tables: {
  assessments: [{ id: "test-1", child_id: "child-1" }], assessment_v2_attempts: [testOf("child-1", start, "2026-12-01")], bank_levels: FROZEN_LEVELS,
} });
beforeEach(() => {
  h.queue.mockReset().mockResolvedValue({ status: "queued", id: "set-1" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("queues nothing for a child placed in Level 2, and says why", async () => {
  h.db = world("2-7");
  expect(await queueFirstPagesNow("test-1", "https://unica.test", "admin")).toEqual({ status: "refused", reason: "This child was placed in Level 2. Level 2 workbooks aren't ready yet" });
  expect(h.queue).not.toHaveBeenCalled();
});

it.each(["assessments", "assessment_v2_attempts"])("queues nothing when %s cannot be read", async (table) => {
  h.db = world("3-4", { fail: [table] });
  await queueFirstPagesNow("test-1", "https://unica.test", "admin");
  expect(h.queue).not.toHaveBeenCalled();
});

it("queues them as before for a child placed in Level 3", async () => {
  h.db = world("3-4");
  expect(await queueFirstPagesNow("test-1", "https://unica.test", "admin")).toEqual({ status: "queued", id: "set-1" });
  expect(h.queue).toHaveBeenCalledOnce();
});

describe("firstPagesForReport", () => {
  const images = [1, 6, 4, 5].map(number => ({ number, path: `parent/book/${number}.png`, width: 100 + number, height: 200 + number }));
  const row = { workbook_id: "book", images, numbers: { lesson: 4, practice: [5, 6] } };
  const signed = images.map(({ path, number }) => ({ path, signedURL: `/signed/${number}` })).reverse();
  const disconnect = () => { throw new TypeError("connection reset"); };

  function reportClient(read = () => Response.json([row]), sign = () => Response.json(signed)) {
    const reads: URL[] = [];
    const signs: unknown[] = [];
    h.db = createClient("https://fixture.invalid", "synthetic", {
      auth: { persistSession: false, autoRefreshToken: false }, db: { retry: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === "GET") {
          reads.push(url);
          return read();
        }
        signs.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
        return sign();
      } },
    });
    return { reads, signs };
  }

  it("reads only the ready preview metadata for this parent and assessment and matches URLs by path in image order", async () => {
    const { reads, signs } = reportClient();
    const pages = await firstPagesForReport("parent", "test-1");
    expect(reads).toHaveLength(1);
    expect(reads[0].pathname).toBe("/rest/v1/workbook_first_pages");
    expect(Object.fromEntries(reads[0].searchParams)).toEqual({
      select: "workbook_id,images:result->files->images,numbers:result->numbers",
      assessment_id: "eq.test-1", parent_id: "eq.parent", status: "eq.ready",
    });
    expect(signs).toEqual([{ path: "/storage/v1/object/sign/workbook-pages", body: { paths: images.map(i => i.path), expiresIn: 900 } }]);
    expect(pages).toEqual(images.map(({ number, width, height }, index) => ({
      number, width, height, kind: ["cover", "practice", "lesson", "practice"][index], url: `https://fixture.invalid/storage/v1/signed/${number}`,
    })));
  });

  it("does not coerce a string lesson number to a matching page number", async () => {
    reportClient(() => Response.json([{ ...row, numbers: { lesson: "4" } }]));
    const pages = await firstPagesForReport("parent", "test-1");
    expect(pages?.map(p => p.kind)).toEqual(["cover", "practice", "practice", "practice"]);
  });

  it("returns no preview when the stored page numbers are missing", async () => {
    reportClient(() => Response.json([{ ...row, numbers: null }]));
    expect(await firstPagesForReport("parent", "test-1")).toBeNull();
  });

  it.each([
    { name: "no matching set", read: () => Response.json([]) },
    { name: "multiple matching sets", read: () => Response.json([row, row]) },
    { name: "missing result", read: () => Response.json([{ workbook_id: "book", images: null, numbers: null }]) },
    { name: "malformed images", read: () => Response.json([{ ...row, images: JSON.stringify(images) }]) },
    { name: "three images", read: () => Response.json([{ ...row, images: images.slice(1) }]) },
    { name: "five images", read: () => Response.json([{ ...row, images: [...images, images[0]] }]) },
    { name: "read error", read: () => Response.json({ message: "failed" }, { status: 400 }) },
    { name: "dropped connection", read: disconnect },
  ])("signs nothing for $name", async ({ read }) => {
    const { reads, signs } = reportClient(read);
    expect(await firstPagesForReport("parent", "test-1")).toBeNull();
    expect(reads).toHaveLength(1);
    expect(signs).toHaveLength(0);
  });

  const badPaths = ["other/book/1.png", "parent/book-other/1.png", 42, null, [images[0].path]];
  it.each(badPaths.map(path => ({ path })))("signs nothing if one image has an invalid path $path", async ({ path }) => {
    const invalid = [...images.slice(1), { ...images[0], path }];
    const { signs } = reportClient(() => Response.json([{ ...row, images: invalid }]));
    expect(await firstPagesForReport("parent", "test-1")).toBeNull();
    expect(signs).toHaveLength(0);
  });

  it.each([
    { name: "signing error", sign: () => Response.json({ message: "failed" }, { status: 400 }) },
    { name: "dropped signing connection", sign: disconnect },
    { name: "missing URL", sign: () => Response.json(signed.slice(1)) },
  ])("returns no partial preview on a $name", async ({ sign }) => {
    const { signs } = reportClient(undefined, sign);
    expect(await firstPagesForReport("parent", "test-1")).toBeNull();
    expect(signs).toHaveLength(1);
  });
});
