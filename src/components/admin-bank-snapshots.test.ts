// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SnapshotMeta } from "@/lib/workbook-v2-bank/types";
import { AdminBankSnapshots } from "./admin-bank-snapshots";

// Workbooks > Bank check (UNI-270): the compare form always names the versions of the result, and an address that cannot
// compare shows why at any number of frozen versions.

const snap = (version: number): SnapshotMeta => ({ id: `snap-${version}`, level_id: "lv-3", version, name: "3", content_hash: `c${version}`,
  manifest_hash: `m${version}`, min_engine_version: "1", item_count: 10, frozen_by: "admin", frozen_at: "2026-12-01T18:00:00Z" });
const view = (from: number, to: number) => ({ from: snap(from), to: snap(to), changes: [] });
const BAD = { from: null, to: 2, problem: "Version bad is not a version number." };

describe("AdminBankSnapshots", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const picks = () => [...host.querySelectorAll("select")].map((s) => s.value);

  it("resets the compare form when a refresh shows another pair", async () => {
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots: [snap(1), snap(2)], compare: view(1, 2), picked: { from: 1, to: 2, problem: null } })));
    expect(picks()).toEqual(["1", "2"]);
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots: [snap(1), snap(2), snap(3)], compare: view(2, 3), picked: { from: 2, to: 3, problem: null } })));
    expect(picks()).toEqual(["2", "3"]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("version 2");
  });

  it.each([[[] as SnapshotMeta[]], [[snap(1)]]])("shows the address problem with %# frozen versions", async (snapshots) => {
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots, compare: null, picked: BAD })));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(BAD.problem);
  });
});
