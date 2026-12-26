// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawFacts, factsView, startFacts, submitFact, type FactsSession } from "@/lib/assessment-v2/facts";
import { FACTS_RECOVERY_LIMIT_MS, FACTS_SHOW_NEXT_MS, PlacementFacts } from "./placement-v2-facts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "11111111-2222-4333-8444-555555555555";
const GRADE = 5;
const SEED = 7;
const drawn = drawFacts(GRADE, SEED, 200);
const right = (position: number) => String(drawn[position].answer);

type Sent = { path: string; method: string; body: { factId: string; response: string; browserMs: number; answerToken: string } | null };
type Net = { delay: number; state: "up" | "hang" };

let session: FactsSession;
let startedAt: number;
let net: Net;
let sent: Sent[];
let inFlight: number;
let mostInFlight: number;
let root: Root;
let host: HTMLElement;
const onPlacement = vi.fn();
const onClosed = vi.fn();

const serverMs = () => Math.round(performance.now() - startedAt);
const tokenAt = (position: number) => `token-${position}`;
const viewNow = () => {
  const view = factsView(session, serverMs());
  const position = session.answers.length;
  return view.status === "running" ? { ...view, position, answerToken: tokenAt(position) } : { ...view, position };
};

function serve({ path, method, body }: Sent): [number, unknown] {
  if (!path.includes("/facts")) return [404, { error: "not_found" }];
  if (path.endsWith("/answers") && body) {
    const saved = submitFact(session, { factId: body.factId, response: body.response, atMs: serverMs(), browserMs: body.browserMs });
    if (!saved.ok) return [409, { error: { answered: "already_answered", ended: "step_ended", full: "step_full" }[saved.reason as string] ?? "not_current_fact" }];
    if (body.answerToken !== tokenAt(session.answers.length)) return [409, { error: "not_current_fact" }];
    session = saved.session;
  } else if (method === "POST" && startedAt < 0) startedAt = performance.now();
  return [200, viewNow()];
}

const wait = (ms: number) => ms > 0 && new Promise((resolve) => setTimeout(resolve, ms));

async function network(url: string, init: RequestInit): Promise<Response> {
  const call: Sent = { path: url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null };
  sent.push(call);
  inFlight += 1;
  mostInFlight = Math.max(mostInFlight, inFlight);
  const aborted = new Promise<never>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
  aborted.catch(() => {});
  try {
    if (net.state === "hang") return await aborted;
    await Promise.race([wait(net.delay / 2), aborted]);
    const [status, body] = serve(call);
    await Promise.race([wait(net.delay / 2), aborted]);
    return new Response(JSON.stringify(body), { status });
  } finally {
    inFlight -= 1;
  }
}

const tick = async (ms: number) => {
  for (let left = ms; left >= 0; left -= 100) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 100)); });
};
const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: RegExp) => buttons().find((b) => label.test(b.textContent ?? ""));
const click = async (label: RegExp) => {
  await act(async () => button(label)!.click());
  await tick(0);
};
const prompt = () => host.querySelector<HTMLElement>('[data-part="fact-prompt"]');
const box = () => prompt()?.lastElementChild?.textContent;
const padOpen = () => buttons().some((b) => b.textContent === "7" && !b.disabled);
const key = (name: string) => act(async () => {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
});
const shownAs = (position: number) => {
  const { a, op, b } = drawn[position];
  return `${a} ${op === "-" ? "−" : op} ${b} =`;
};
const showing = () => prompt()?.firstElementChild?.textContent;
const typeIn = async (value: string) => {
  for (const digit of value) await key(digit);
};
const answer = async (position: number, think = 1000) => {
  expect(showing()).toBe(shownAs(position));
  await tick(think);
  await typeIn(right(position));
  await key("Enter");
};
const saved = () => session.answers.map(({ response }) => response);
const rights = (count: number) => Array.from({ length: count }, (_, i) => right(i));
const answersSent = () => sent.filter(({ path }) => path.endsWith("/answers"));

const open = async () => {
  await act(async () => root.render(createElement(PlacementFacts, { attempt: { attemptId: ID, token: "t".repeat(43) }, mode: "start", onPlacement, onClosed })));
  await tick(net.delay);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  session = startFacts({ grade: GRADE, seed: SEED });
  startedAt = -1;
  net = { delay: 0, state: "up" };
  sent = [];
  inFlight = 0;
  mostInFlight = 0;
  onPlacement.mockReset();
  onClosed.mockReset();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(network));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a warm-up whose replies come in time", () => {
  it.each([0, 40, FACTS_SHOW_NEXT_MS - 2])("shows the next fact only when the reply comes, as it always did, at %i ms", async (delay) => {
    net.delay = delay;
    await open();
    for (let i = 0; i < 4; i++) {
      await answer(i);
      if (delay > 0) {
        await tick(delay - 1);
        expect(showing()).toBe(shownAs(i));
        expect(box()).toBe(right(i));
        expect(padOpen()).toBe(false);
        await tick(1);
      }
      expect(showing()).toBe(shownAs(i + 1));
      expect(padOpen()).toBe(true);
    }
    expect(saved()).toEqual(rights(4));
    expect(session.answers.slice(1).map(({ atMs }, i) => atMs - session.answers[i].atMs)).toEqual([1000 + delay, 1000 + delay, 1000 + delay]);
    expect(answersSent().map(({ body }) => body?.browserMs)).toEqual([1000, 1000, 1000, 1000]);
    expect(sent).toHaveLength(5);
  });
});

describe("a preview on a slow connection", () => {
  async function slowSave() {
    net.delay = 800;
    await open();
    await answer(0);
    await tick(799);
    expect(showing()).toBe(shownAs(0));
    await tick(1);
    await answer(1);
    await tick(FACTS_SHOW_NEXT_MS - 1);
    expect(showing()).toBe(shownAs(1));
    await tick(1);
    expect(showing()).toBe(shownAs(2));
    expect(box()).toBe("");
    expect(padOpen()).toBe(false);
  }

  it("shows the next fact once, but only takes an answer with its confirmed token", async () => {
    await slowSave();
    const preview = prompt();
    expect(document.activeElement).toBe(preview);
    await typeIn("99");
    await key("Enter");
    await click(/Submit/);
    expect(answersSent()).toHaveLength(2);
    await tick(800 - FACTS_SHOW_NEXT_MS);
    expect(prompt()).toBe(preview);
    expect(box()).toBe("");
    expect(padOpen()).toBe(true);
    await answer(2, 400);
    await tick(800);
    expect(saved()).toEqual(rights(3));
    expect(answersSent()[2].body).toMatchObject({ answerToken: tokenAt(2), browserMs: 1000 });
    expect(mostInFlight).toBe(1);
  });

  it.each([[1501, 1000], [1000, 1501]])("waits for confirmation after answers taking %i and %i ms", async (first, second) => {
    net.delay = 800;
    await open();
    await answer(0, first);
    await tick(800);
    await answer(1, second);
    await tick(799);
    expect(showing()).toBe(shownAs(1));
    expect(padOpen()).toBe(false);
    await tick(1);
    expect(showing()).toBe(shownAs(2));
    expect(saved()).toEqual(rights(2));
  });

  it("never opens a preview on a quick link's first stalled save, even after 19 seconds", async () => {
    net.delay = 40;
    await open();
    await answer(0);
    await tick(40);
    net.state = "hang";
    await answer(1);
    await tick(19_000);
    expect(showing()).toBe(shownAs(1));
    expect(padOpen()).toBe(false);
    await answer(1, 0);
    expect(answersSent()).toHaveLength(2);
  });

  it("keeps the current fact when the browser reports going offline on a slow link", async () => {
    net.delay = 800;
    await open();
    await answer(0);
    await tick(800);
    net.state = "hang";
    vi.stubGlobal("navigator", { onLine: false });
    await answer(1);
    await tick(5000);
    expect(showing()).toBe(shownAs(1));
    expect(padOpen()).toBe(false);
  });

  it("does not queue a second answer when a slow link goes offline through the deadline", async () => {
    net.delay = 800;
    await open();
    await tick(112_000 - serverMs());
    await answer(0, 0);
    await tick(800);
    await answer(1);
    await tick(800);
    net.state = "hang";
    await answer(2, 400);
    await tick(FACTS_SHOW_NEXT_MS);
    expect(showing()).toBe(shownAs(3));
    await answer(3, 500);
    expect(box()).toBe("");
    await tick(FACTS_RECOVERY_LIMIT_MS);
    expect(answersSent()).toHaveLength(3);
    expect(saved()).toEqual(rights(2));
    expect(text()).toContain("Try again");
    net.state = "up";
    await click(/Try again/);
    await tick(800);
    expect(text()).toContain("Warm-up done.");
    expect(answersSent()).toHaveLength(3);
  });

  it("keeps the submitted answer for retry when a previewed save fails", async () => {
    net.delay = 800;
    await open();
    await answer(0);
    await tick(800);
    vi.mocked(fetch).mockImplementationOnce(async () => {
      await wait(500);
      throw new TypeError("offline");
    });
    await answer(1);
    await tick(FACTS_SHOW_NEXT_MS);
    expect(showing()).toBe(shownAs(2));
    await tick(1500);
    expect(showing()).toBe(shownAs(1));
    expect(box()).toBe(right(1));
    expect(padOpen()).toBe(false);
    await click(/Try again/);
    await tick(800);
    expect(saved()).toEqual(rights(2));
    expect(showing()).toBe(shownAs(2));
    await answer(2);
    expect(answersSent().at(-1)?.body?.browserMs).toBe(3300);
    await tick(800);
    await answer(3);
    await tick(FACTS_SHOW_NEXT_MS);
    expect(showing()).toBe(shownAs(3));
  });
});
