import { beforeEach, expect, it, vi } from "vitest";

// /admin/bank and its topic page are admin-only (UNI-267): a parent session ends in notFound() (404) before any bank read.
const state = vi.hoisted(() => ({ allowed: true, deps: vi.fn() }));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: async () => { if (!state.allowed) throw Error("notFound"); return { email: "admin@example.invalid" }; } }));
vi.mock("@/lib/admin-bank-server", () => ({ adminBankDeps: state.deps }));
vi.mock("server-only", () => ({}));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: () => null }));
import BankPage from "./page";
import BankTopicPage from "./levels/[levelId]/topics/[topicId]/page";

beforeEach(() => { state.allowed = true; state.deps.mockReset().mockReturnValue(null); });

it("refuses a parent session on the levels page before any bank read", async () => {
  state.allowed = false;
  await expect(BankPage({ searchParams: Promise.resolve({}) } as Parameters<typeof BankPage>[0])).rejects.toThrow("notFound");
  expect(state.deps).not.toHaveBeenCalled();
});

it("refuses a parent session on a topic page before any bank read", async () => {
  state.allowed = false;
  await expect(BankTopicPage({ params: Promise.resolve({ levelId: "level-3", topicId: "topic-1" }) } as Parameters<typeof BankTopicPage>[0])).rejects.toThrow("notFound");
  expect(state.deps).not.toHaveBeenCalled();
});

it("reads the bank for an admin", async () => {
  await BankPage({ searchParams: Promise.resolve({}) } as Parameters<typeof BankPage>[0]);
  expect(state.deps).toHaveBeenCalledOnce();
});
