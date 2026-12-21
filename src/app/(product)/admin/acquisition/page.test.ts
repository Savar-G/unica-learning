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

it("separates the selected payment month from the assessment cohort and formats CAD cents", async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: [
    { channel: "chatgpt", evidence: "tag", landing: "/resources/kumon-alternatives", net_cents: 13998, paying_families: 1, first_payments: 1 },
  ], error: null });
  const output = await render({ period: "last-month" });
  expect(rpc).toHaveBeenCalledWith("assessment_revenue_summary", { p_last_month: true });
  expect(output).toContain("/resources/kumon-alternatives");
  expect(output).toContain("$139.98");
  expect(output).toContain("No consented assessments");
});

it("does not show a failed payment lookup as zero revenue", async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null }).mockRejectedValueOnce(new Error("unavailable"));
  const output = await render();
  expect(output).toContain("Payment totals are unavailable");
  expect(output).not.toContain("$0.00");
});

it("keeps a US waitlist visit separate from a Canadian workbook payment", async () => {
  const us = "/math-assessment/us";
  const guide = "/resources/math-workbook-placement";
  const shared = { channel: "chatgpt", evidence: "tag", attempts: 1, completions: 1, saves: 1, opens: 1 };
  rpc.mockResolvedValueOnce({ data: [
    { ...shared, landing: us, claim_method: "link", market: "US", offers: 0, joins: 1, subscriptions: 0 },
    { ...shared, landing: guide, claim_method: "report", market: "CA", offers: 1, joins: 0, subscriptions: 1 },
  ], error: null }).mockResolvedValueOnce({ data: [
    { channel: "chatgpt", evidence: "tag", landing: guide, net_cents: 7999, paying_families: 1, first_payments: 1 },
  ], error: null });
  const html = await render();
  const rows = html.split("<tr>").slice(1).map(row => row.split("</tr>")[0]);
  const payment = rows.find(row => row.includes("$79.99"));
  expect(payment).toContain(guide);
  expect(payment).not.toContain(us);
  expect(rows.some(row => row.includes(us) && row.includes("Email link") && row.includes("US"))).toBe(true);
});
