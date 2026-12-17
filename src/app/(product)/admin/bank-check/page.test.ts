// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GoLiveView } from "@/lib/admin-bank-check";
import type { BankCheckView } from "@/lib/admin-bank-check-server";

// UNI-407: Bank check offers "Make this level live" for a draft level whose newest frozen version is a full workbook
// freeze, and says why not otherwise. The page is rendered as the admin sees it, over a stand-in view; the button sends
// back the level's read time and the frozen version the page showed. Every id is invented.
const f = vi.hoisted(() => ({ view: null as unknown, refresh: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: f.refresh, push: () => undefined }) }));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: async () => ({ email: "admin@example.invalid" }) }));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("@/lib/admin-bank-check-server", () => ({ loadBankCheckView: async () => f.view }));
import Page from "./page";

const AT = "2026-12-13T19:00:00.000Z";
const SNAP = "00000000-0000-4000-8000-00000000005a";
const snapshot = (version: number, scope: "full" | "test" = "full") => ({
  id: version === 2 ? SNAP : `00000000-0000-4000-8000-00000000000${version}`, level_id: "level-9", version, name: `level-9-v${version}`, content_hash: "h".repeat(64),
  manifest_hash: "m".repeat(64), min_engine_version: "1", item_count: 3, frozen_by: "Admin", frozen_at: "2026-12-12T00:00:00Z", scope,
});
const view = (goLive: GoLiveView, snapshots = [snapshot(1), snapshot(2)]): BankCheckView => ({
  level: { id: "level-9", name: "Level 9", levelName: "9" }, levels: [{ id: "level-9", name: "Level 9" }],
  ready: { ready: false, approved: 0, items: 3, problems: [] } as unknown as BankCheckView["ready"], topics: 0, choices: [], snapshots,
  compare: null, picked: { from: null, to: null, problem: null }, nextVersion: snapshots.length + 1, copyVersion: null, goLive,
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const fetched = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true, already: false, line: "The level is live, from frozen version 2." }), { status: 200, headers: { "content-type": "application/json" } }));
beforeEach(() => {
  fetched.mockClear(); f.refresh.mockClear();
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("confirm", () => true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

async function render(v: BankCheckView) {
  f.view = v;
  const page = await Page({ searchParams: Promise.resolve({ level: "level-9" }), params: Promise.resolve({}) } as never);
  await act(async () => root.render(page));
}
const liveButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Make this level live") ?? null;
const goLive = () => host.querySelector("section[aria-labelledby='bc-live']")!;

describe("the Go live section of Bank check", () => {
  it("offers Make this level live for a fully frozen draft level, and sends what the page showed", async () => {
    await render(view({ state: "ready", expected: AT, snapshotId: SNAP, snapshotVersion: 2 }));
    expect(goLive().textContent).toContain("Version 2, the newest frozen version, is a full workbook freeze.");
    await act(async () => liveButton()!.click());
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(String(fetched.mock.calls[0][0])).toBe("/api/admin/bank-levels/level-9/live");
    expect(JSON.parse(String(fetched.mock.calls[0][1]?.body))).toEqual({ expected: AT, snapshotId: SNAP, snapshotVersion: 2 });
    expect(goLive().textContent).toContain("The level is live, from frozen version 2.");
    expect(f.refresh).toHaveBeenCalledTimes(1);
  });

  it.each<[string, GoLiveView, string]>([
    ["frozen for the placement test only", { state: "test-only", snapshotVersion: 2 }, "Version 2, the newest frozen version, is for the placement test only."],
    ["not frozen", { state: "not-frozen" }, "Freeze the whole workbook level first."],
    ["live already", { state: "live" }, "This level is live."],
    ["retired", { state: "retired" }, "This level is retired."],
  ])("says why a level %s cannot be made live, with no button", async (_, state, line) => {
    await render(view(state));
    expect(goLive().textContent).toContain(line);
    expect(liveButton()).toBeNull();
  });
});
