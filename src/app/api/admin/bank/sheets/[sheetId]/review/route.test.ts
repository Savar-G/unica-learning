import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewWorld } from "@/lib/workbook-v2-review/review.fixtures";
const fake = vi.hoisted(() => ({ admin: true as boolean, world: null as unknown as ReviewWorld | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (fake.admin ? { db: "admin-db", userId: "u-savar", email: "savar@example.invalid" } : null) }));
vi.mock("@/lib/workbook-v2-review/server", () => ({ sheetReviewDeps: () => fake.world, reviewerName: async () => "Savar" }));
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS } from "@/lib/workbook-v2-review/review.fixtures";
import { GET, POST } from "./route";

// UNI-268: the sheet review route. GET opens the sheet and answers its timing; POST writes one action as the admin.

const ORIGIN = "https://test.invalid";
const ctx = (sheetId: string = SYNTH_SHEETS.columns) => ({ params: Promise.resolve({ sheetId }) });
const url = (sheetId: string = SYNTH_SHEETS.columns) => `${ORIGIN}/api/admin/bank/sheets/${sheetId}/review`;
const post = (body: unknown, { origin = ORIGIN, sheetId = SYNTH_SHEETS.columns }: { origin?: string; sheetId?: string } = {}) =>
  POST(new Request(url(sheetId), { method: "POST", headers: { origin, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(sheetId));
const get = (sheetId: string = SYNTH_SHEETS.columns) => GET(new Request(url(sheetId)), ctx(sheetId));
/** The inputs hash of the pages that the page shows now. */
const shown = async (sheetId: string = SYNTH_SHEETS.columns) => sheetInputsOf(await fake.world!.bank.readLevel(SYNTH_LEVEL))(sheetId)!;

beforeEach(async () => {
  fake.admin = true;
  fake.world = await reviewWorld();
});

describe("GET /api/admin/bank/sheets/[sheetId]/review", () => {
  it("answers 404 to a non-admin and for an unknown sheet", async () => {
    fake.admin = false;
    expect((await get()).status).toBe(404);
    fake.admin = true;
    expect((await get("synth-review-missing")).status).toBe(404);
  });

  it("opens the sheet and answers its status, sizes and timing, drawing once", async () => {
    const first = await get();
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body).toMatchObject({ httpStatus: 200, sheetId: SYNTH_SHEETS.columns, revision: 1, cache: "miss", pages: 6, problem: null });
    expect(body.imageBytes).toBeGreaterThan(0);
    expect(body.payloadBytes).toBe(Buffer.byteLength(JSON.stringify(body)));
    expect(Object.keys(body.parts)).toEqual(["readMs", "planMs", "cacheMs", "renderMs", "storeMs", "signMs", "otherMs"]);
    expect((await (await get()).json()).cache).toBe("hit");
  });

  it("answers 503 without the database", async () => {
    fake.world = null;
    expect((await get()).status).toBe(503);
  });
});

describe("POST /api/admin/bank/sheets/[sheetId]/review", () => {
  it("answers 404 to a non-admin and 403 to another origin, before any write", async () => {
    fake.admin = false;
    expect((await post({ action: "comment", revision: 1, body: "x" })).status).toBe(404);
    fake.admin = true;
    expect((await post({ action: "comment", revision: 1, body: "x" }, { origin: "https://other.invalid" })).status).toBe(403);
    expect(fake.world!.comments.rows).toEqual([]);
  });

  it.each(["not json", { action: "comment", revision: 1 }, { action: "decide", revision: 1, decision: "ok" }, JSON.stringify({ action: "comment", revision: 1, body: "x".repeat(20_000) })])("answers 400 to %j", async (body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("writes a comment and a decision as the signed-in admin, and refuses a stale revision with 409", async () => {
    const commented = await post({ action: "comment", revision: 1, body: "Labels overlap.", seed: 1, side: "back" });
    expect(commented.status).toBe(200);
    expect(await commented.json()).toEqual({ ok: true, commentId: 1 });
    const inputs = await shown();
    const decided = await post({ action: "decide", revision: 1, inputs, decision: "rejected", note: "Fix the labels.", request: randomUUID(), engine: ENGINE_VERSION });
    expect(await decided.json()).toMatchObject({ ok: true, decision: "rejected" });
    expect(await fake.world!.bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ reviewer: "Savar", decision: "rejected", revision: 1 })]);
    const stale = await post({ action: "decide", revision: 2, inputs, decision: "approved", request: randomUUID(), engine: ENGINE_VERSION });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toContain("is at revision 1, not revision 2");
  });

  it("refuses an approval with 409 until the pages are drawn, then takes it", async () => {
    const approve = async () => post({ action: "decide", revision: 1, inputs: await shown(), decision: "approved", request: randomUUID(), engine: ENGINE_VERSION });
    const refused = await approve();
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("cannot be approved");
    expect((await get()).status).toBe(200);
    expect(await (await approve()).json()).toMatchObject({ ok: true, decision: "approved" });
  });

  it("answers 404 for a sheet no level has", async () => {
    expect((await post({ action: "decide", revision: 1, inputs: "0".repeat(64), decision: "approved", request: randomUUID(), engine: ENGINE_VERSION }, { sheetId: "synth-review-missing" })).status).toBe(404);
  });
});
