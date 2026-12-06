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

  it("keeps the versions that the founder picked across a refresh, and the result names its own pair", async () => {
    const three = [snap(1), snap(2), snap(3)];
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots: three, compare: view(2, 3), picked: { from: 2, to: 3, problem: null } })));
    const from = host.querySelector<HTMLSelectElement>('select[name="from"]')!;
    await act(async () => {
      from.value = "1";
      from.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots: [...three, snap(4)], compare: view(3, 4), picked: { from: 3, to: 4, problem: null } })));
    expect(picks()).toEqual(["1", "3"]);
    expect(host.querySelector('[aria-label="Compare result"] h3')?.textContent).toBe("Changes from version 3 to version 4");
  });

  it("starts the compare form fresh on another level, and keeps the picks on the same level", async () => {
    const three = [snap(1), snap(2), snap(3)];
    const props = (levelId: string) => ({ levelId, snapshots: three, compare: view(2, 3), picked: { from: 2, to: 3, problem: null } });
    await act(async () => root.render(createElement(AdminBankSnapshots, props("lv-4"))));
    const from = host.querySelector<HTMLSelectElement>('select[name="from"]')!;
    await act(async () => {
      from.value = "1";
      from.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => root.render(createElement(AdminBankSnapshots, props("lv-4"))));
    expect(picks()).toEqual(["1", "3"]);
    await act(async () => root.render(createElement(AdminBankSnapshots, props("lv-3"))));
    expect(picks()).toEqual(["2", "3"]);
    expect(host.querySelector<HTMLInputElement>('input[name="level"]')?.value).toBe("lv-3");
  });

  it.each([
    [{ from: 99, to: 1, problem: "Version 99 of this level is not frozen. Pick two frozen versions." }],
    [{ from: null, to: 1, problem: "The address must name each version once, as a version number. Pick two frozen versions to compare." }],
  ])("never selects a version that the address did not ask for: %j", async (picked) => {
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots: [snap(1), snap(2), snap(3), snap(4)], compare: null, picked })));
    expect(picks()).toEqual(["", "1"]);
    expect(host.querySelector<HTMLSelectElement>('select[name="from"]')?.selectedOptions[0].textContent).toBe("Choose a version");
  });

  it.each([[[] as SnapshotMeta[]], [[snap(1)]]])("shows the address problem with %# frozen versions", async (snapshots) => {
    await act(async () => root.render(createElement(AdminBankSnapshots, { levelId: "lv-3", snapshots, compare: null, picked: BAD })));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(BAD.problem);
  });
});
