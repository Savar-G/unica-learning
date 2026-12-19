import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const { requireAdmin, rpc } = vi.hoisted(() => ({ requireAdmin: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ requireAdmin }));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: ReactNode }) => children }));
import AdminAcquisition from "./page";

const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await AdminAcquisition({ searchParams: Promise.resolve(query), params: Promise.resolve({}) }));

beforeEach(() => {
  requireAdmin.mockReset().mockResolvedValue({ email: "admin@example.invalid" });
  rpc.mockReset();
});

it("requires admin access before reading counts even with a demo query outside development", async () => {
  requireAdmin.mockRejectedValue(new Error("notFound"));
  await expect(render({ demo: "1" })).rejects.toThrow("notFound");
  expect(rpc).not.toHaveBeenCalled();
});

it("distinguishes an empty acquisition report from an unavailable one", async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null });
  expect(await render()).toContain("No consented assessments in this period.");
  expect(rpc).toHaveBeenCalledWith("assessment_acquisition_summary");
  rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
  expect(await render()).toContain("Assessment counts are unavailable.");
});
