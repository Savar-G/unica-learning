import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminBankDeps } from "@/lib/admin-bank-load";
const fake = vi.hoisted(() => ({ admin: true as boolean, deps: null as unknown as AdminBankDeps | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (fake.admin ? { db: "admin-db", userId: "u-savar", email: "savar@example.invalid" } : null) }));
vi.mock("@/lib/admin-bank-server", () => ({ adminBankDeps: () => fake.deps }));
import { reviewWorld, SYNTH_LEVEL } from "@/lib/workbook-v2-review/review.fixtures";
import { GET } from "./route";

// UNI-272: the ladder chart image of a level. Admins only; the synthetic level "99" of the sheet review.

const get = (levelId: string, query = "") =>
  GET(new Request(`https://test.invalid/api/admin/bank/levels/${levelId}/chart${query}`), { params: Promise.resolve({ levelId }) });

beforeEach(async () => {
  fake.admin = true;
  const world = await reviewWorld();
  fake.deps = { bank: world.bank, comments: world.comments, cache: world.cache, signoffs: async () => [], ladder: () => null };
});

describe("GET /api/admin/bank/levels/[levelId]/chart", () => {
  it("answers 404 to a non-admin, for an unknown level and for an unknown snapshot", async () => {
    fake.admin = false;
    expect((await get(SYNTH_LEVEL)).status).toBe(404);
    fake.admin = true;
    expect((await get("no-such-level")).status).toBe(404);
    expect((await get(SYNTH_LEVEL, "?snapshot=no-such-snapshot")).status).toBe(404);
  });

  it("draws the working copy's chart as an SVG image, and saves it as a file on ?download=1", async () => {
    const shown = await get(SYNTH_LEVEL);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(shown.headers.get("content-disposition")).toBeNull();
    expect(await shown.text()).toContain("Level 99 ladder chart");
    const saved = await get(SYNTH_LEVEL, "?download=1");
    expect(saved.headers.get("content-disposition")).toBe('attachment; filename="level-99-ladder-chart-working-copy.svg"');
  });

  it("answers 503 without the database", async () => {
    fake.deps = null;
    expect((await get(SYNTH_LEVEL)).status).toBe(503);
  });
});
