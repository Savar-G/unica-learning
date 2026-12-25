import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";

const f = vi.hoisted(() => ({ requireAdmin: vi.fn(), serviceSelect: vi.fn(), readScanMarking: vi.fn(), scanMarkChanges: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: f.requireAdmin }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({ from: () => ({ select: f.serviceSelect }) }) }));
vi.mock("@/lib/scan-marking-server", () => ({ readScanMarking: f.readScanMarking }));
vi.mock("@/lib/scan-marking-store", () => ({ markingCommand: vi.fn(), scanMarkChanges: f.scanMarkChanges }));
vi.mock("@/components/admin-frame", () => ({
  AdminFrame: ({ children }: { children: ReactNode }) => createElement("main", null, children),
}));

const id = "00000000-0000-4000-8000-000000000001";
const page = () => Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });

function query(result: { data: unknown; error: unknown }) {
  const cursor = {
    eq: () => cursor,
    maybeSingle: async () => result,
  };
  return cursor;
}

beforeEach(() => {
  vi.resetAllMocks();
  f.requireAdmin.mockResolvedValue({
    email: "admin@example.invalid",
    db: { from: () => ({ select: () => query({ data: { parent_id: "synthetic-family", state: "rejected" }, error: null }) }) },
  });
  f.readScanMarking.mockResolvedValue({ marks: [], items: [], photoAvailable: false, detail: null });
  f.scanMarkChanges.mockResolvedValue([]);
  f.serviceSelect.mockImplementation((columns: string) => query({
    data: columns === "reject_reason" ? { reject_reason: "qr" } : { photo_check: null },
    error: null,
  }));
});

it("shows the stored refusal in plain words on the existing scan detail", async () => {
  const html = renderToStaticMarkup(await page());
  expect(html).toContain("The page code could not be read.");
});

it("keeps the detail available when the reason column has not been applied", async () => {
  f.serviceSelect.mockImplementation((columns: string) => query(columns === "reject_reason"
    ? { data: null, error: { code: "42703" } }
    : { data: { photo_check: null }, error: null }));
  const html = renderToStaticMarkup(await page());
  expect(html).toContain("No reason was recorded.");
});

it("shows not found for a missing scan even when its mark changes fail first", async () => {
  f.readScanMarking.mockImplementation(() => new Promise((done) => setTimeout(done, 5, null)));
  f.scanMarkChanges.mockRejectedValue(new Error("marking_shape"));
  await expect(page()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
});
