// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExchangeControls } from "@/components/maya-exchange-controls";
import { SHARE_OBJECT, type ExchangeTarget } from "@/lib/maya/checked-exchange";

// #1155 review: a checked move on its way gives feedback, not only a disabled button.

const target: ExchangeTarget = { lessonId: "lesson", turnId: "share", boardRevision: 1, objectId: SHARE_OBJECT, batchId: "show-tens" };
let root: Root, host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the checked move while it is pending", () => {
  it("marks the group busy and the button says so, and stays disabled until the board answers", async () => {
    // Falsifier: the button only disables, with no busy state or words for assistive technology.
    let answer: (ok: boolean) => void = () => {};
    const submit = () => new Promise<boolean>((resolve) => { answer = resolve; });
    await act(async () => root.render(createElement(ExchangeControls, { target, submit })));
    const group = host.querySelector('[role="group"]')!;
    const go = host.querySelector<HTMLButtonElement>(".desk-exchange-go")!;
    expect(group.getAttribute("aria-busy")).toBe("false");
    expect(go.textContent).toBe("Share the tens");
    await act(async () => go.click());
    expect(group.getAttribute("aria-busy")).toBe("true");
    expect(go.disabled).toBe(true);
    expect(go.textContent).toBe("Sharing…");
    await act(async () => answer(true));
    expect(group.getAttribute("aria-busy")).toBe("false");
    expect(go.disabled).toBe(false);
    expect(go.textContent).toBe("Share the tens");
  });
});
