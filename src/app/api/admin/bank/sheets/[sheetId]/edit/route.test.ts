import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewWorld } from "@/lib/workbook-v2-review/review.fixtures";
const fake = vi.hoisted(() => ({ admin: true as boolean, world: null as unknown as ReviewWorld | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (fake.admin ? { db: "admin-db", userId: "u-savar", email: "savar@example.invalid" } : null) }));
vi.mock("@/lib/workbook-v2-review/server", () => ({ sheetReviewDeps: () => fake.world, reviewerName: async () => "Savar" }));
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS } from "@/lib/workbook-v2-review/review.fixtures";
import { fieldText, limitsFromFields, sheetEditView, type SheetEdit } from "@/lib/workbook-v2-review/sheet-edit";
import { POST } from "./route";

// UNI-269: the edit route of a sheet. Admins only, same origin only; a save is checked as the import checks a draft.

const ORIGIN = "https://test.invalid";
const ctx = (sheetId: string = SYNTH_SHEETS.columns) => ({ params: Promise.resolve({ sheetId }) });
const post = (body: unknown, { origin = ORIGIN, sheetId = SYNTH_SHEETS.columns }: { origin?: string; sheetId?: string } = {}) =>
  POST(new Request(`${ORIGIN}/api/admin/bank/sheets/${sheetId}/edit`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(sheetId));

/** The columns sheet's form as the page sends it, with nothing changed. */
async function form(): Promise<SheetEdit> {
  const view = sheetEditView(await fake.world!.bank.readLevel(SYNTH_LEVEL), SYNTH_SHEETS.columns)!;
  const side = (i: number) => ({
    instruction: view.sides[i].instruction, method: view.sides[i].method,
    rows: view.sides[i].rows.map((r) => ({ id: r.id, items: r.items, limits: (limitsFromFields(r.fields.map(fieldText)) as { limits: unknown }).limits })),
  });
  return { version: view.version, revision: view.revision, sides: { front: side(0), back: side(1) }, questions: [] };
}

beforeEach(async () => {
  fake.admin = true;
  fake.world = await reviewWorld();
});

describe("POST /api/admin/bank/sheets/[sheetId]/edit", () => {
  it("answers 404 to a non-admin and for an unknown sheet, and 403 for another origin", async () => {
    fake.admin = false;
    expect((await post(await form())).status).toBe(404);
    fake.admin = true;
    expect((await post(await form(), { sheetId: "synth-review-missing" })).status).toBe(404);
    expect((await post(await form(), { origin: "https://elsewhere.invalid" })).status).toBe(403);
  });

  it("answers 400 for a body that is not an edit, and 503 without the database", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ revision: 1 })).status).toBe(400);
    const body = await form();
    fake.world = null;
    expect((await post(body)).status).toBe(503);
  });

  it("saves a change as the next revision", async () => {
    const body = await form();
    body.sides.front.instruction = "Multiply. Start with the ones digit.";
    const response = await post(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, revision: 2, questions: [], unchanged: false });
  });

  it("answers 409 with the problems in plain words, and writes nothing", async () => {
    const body = await form();
    (body.sides.front.rows[0].limits as { a: { min: number } }).a.min = 99;
    const before = (await fake.world!.bank.readLevel(SYNTH_LEVEL)).version;
    const response = await post(body);
    expect(response.status).toBe(409);
    const answer = await response.json();
    expect(answer).toMatchObject({ ok: false, error: "The edit was not saved. Nothing was written." });
    expect(answer.problems.join(" ")).toContain("a.min is more than a.max");
    expect((await fake.world!.bank.readLevel(SYNTH_LEVEL)).version).toBe(before);
  });
});
