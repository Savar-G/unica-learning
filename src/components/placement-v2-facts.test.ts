// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawFacts, endFacts, factsView, startFacts, submitFact, type FactsSession } from "@/lib/assessment-v2/facts";
import { FACTS_RECOVERY_LIMIT_MS, FACTS_SHOW_NEXT_MS, PlacementFacts } from "./placement-v2-facts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "11111111-2222-4333-8444-555555555555";
const GRADE = 5;
const SEED = 7;
const drawn = drawFacts(GRADE, SEED, 200);
const right = (position: number) => String(drawn[position].answer);

type Sent = { path: string; method: string; at: number; body: { factId: string; response: string; browserMs: number; answerToken: string } | null };
type Net = { delay: number; state: "up" | "down" | "hang"; loseReplies: boolean };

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
const answerOnServer = (response: string) => {
  const factId = drawn[session.answers.length].id;
  const saved = submitFact(session, { factId, response, atMs: serverMs() });
  if (saved.ok) session = saved.session;
};

function serve({ path, method, body }: Sent): [number, unknown] {
  if (!path.includes("/facts")) return [404, { error: "not_found" }];
  if (path.endsWith("/answers") && body) {
    const saved = submitFact(session, { factId: body.factId, response: body.response, atMs: serverMs(), browserMs: body.browserMs });
    if (!saved.ok) return [409, { error: { answered: "already_answered", ended: "step_ended", full: "step_full" }[saved.reason as string] ?? "not_current_fact" }];
    if (body.answerToken !== tokenAt(session.answers.length)) return [409, { error: "not_current_fact" }];
    session = saved.session;
  } else if (path.endsWith("/end")) session = endFacts(session, serverMs());
  else if (method === "POST" && startedAt < 0) startedAt = performance.now();
  return [200, viewNow()];
}

const wait = (ms: number) => ms > 0 && new Promise((resolve) => setTimeout(resolve, ms));

async function network(url: string, init: RequestInit): Promise<Response> {
  const call: Sent = { path: url, method: init.method ?? "GET", at: performance.now(), body: init.body ? JSON.parse(String(init.body)) : null };
  sent.push(call);
  inFlight += 1;
  mostInFlight = Math.max(mostInFlight, inFlight);
  const aborted = new Promise<never>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
  aborted.catch(() => {});
  try {
    if (net.state === "down") throw new TypeError("offline");
    if (net.state === "hang") return await aborted;
    await Promise.race([wait(net.delay / 2), aborted]);
    const [status, body] = serve(call);
    if (net.loseReplies) throw new TypeError("connection reset");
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
const UNCHECKED = "We couldn't check if your answer was saved. Try again, or go to Question 1.";
const box = () => prompt()?.lastElementChild?.textContent;
const alert = () => host.querySelector('[role="alert"]')?.textContent ?? null;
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

const open = async (mode: "start" | "resume" = "start") => {
  await act(async () => root.render(createElement(PlacementFacts, { attempt: { attemptId: ID, token: "t".repeat(43) }, mode, onPlacement, onClosed })));
  await tick(net.delay);
};
const close = async () => {
  await act(async () => root.unmount());
  root = createRoot(host);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  session = startFacts({ grade: GRADE, seed: SEED });
  startedAt = -1;
  net = { delay: 0, state: "up", loseReplies: false };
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
  await close();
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

describe("a warm-up whose replies are late", () => {
  it("shows the next fact after 200 ms and not before, takes focus once, and a late reply changes nothing the child sees", async () => {
    net.delay = 800;
    await open();
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS - 1);
    expect(showing()).toBe(shownAs(0));
    expect(padOpen()).toBe(false);
    await tick(1);
    const second = prompt();
    expect(showing()).toBe(shownAs(1));
    expect(padOpen()).toBe(true);
    expect(document.activeElement).toBe(second);
    await key(right(1)[0]);
    await tick(800);
    expect(saved()).toEqual(rights(1));
    expect(prompt()).toBe(second);
    expect(document.activeElement).toBe(second);
    expect(box()).toBe(right(1)[0]);
    expect(alert()).toBeNull();
    expect(host.querySelector('p[role="status"]')).toBeNull();
    await typeIn(right(1).slice(1));
    await key("Enter");
    expect(answersSent().map(({ body }) => body?.browserMs)).toEqual([1000, 800]);
  });

  it("gives a child on any slow link the same recorded pace", async () => {
    const paces: number[][] = [];
    for (const delay of [FACTS_SHOW_NEXT_MS, 400, 900]) {
      session = startFacts({ grade: GRADE, seed: SEED });
      startedAt = -1;
      net.delay = delay;
      await open();
      for (let i = 0; i < 5; i++) {
        await answer(i);
        await tick(FACTS_SHOW_NEXT_MS);
      }
      await tick(5000);
      paces.push(session.answers.slice(1).map(({ atMs }, i) => atMs - session.answers[i].atMs));
      await close();
    }
    expect(paces).toEqual(Array(3).fill(Array(4).fill(1000 + FACTS_SHOW_NEXT_MS)));
  });

  it("holds one answer behind the one on its way, then sends it with the new token", async () => {
    net.delay = 3000;
    await open();
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 500);
    await tick(1000);
    expect(showing()).toBe(shownAs(1));
    expect(box()).toBe(right(1));
    expect(padOpen()).toBe(false);
    expect(answersSent()).toHaveLength(1);
    await tick(1310);
    expect(answersSent()).toHaveLength(2);
    expect(showing()).toBe(shownAs(2));
    await answer(2, 200);
    await tick(20_000);
    expect(saved()).toEqual(rights(3));
    expect(mostInFlight).toBe(1);
    expect(answersSent().map(({ body }) => body?.answerToken)).toEqual([tokenAt(0), tokenAt(1), tokenAt(2)]);
    expect(answersSent().slice(0, 2).map(({ body }) => body?.browserMs)).toEqual([1000, 500]);
    expect(sent).toHaveLength(4);
  });

  it("takes one answer from a double tap on Submit and from repeated Enter keys", async () => {
    net.delay = 900;
    await open();
    const twice = async (position: number) => {
      await typeIn(right(position));
      await act(async () => {
        const submit = button(/Submit/)!;
        submit.click();
        submit.click();
        for (let i = 0; i < 3; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
    };
    await twice(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await twice(1);
    await key("5");
    await key("Enter");
    await tick(710);
    expect(showing()).toBe(shownAs(2));
    expect(box()).toBe("");
    await tick(5000);
    expect(saved()).toEqual(rights(2));
    expect(answersSent()).toHaveLength(2);
  });

  it("shows the answer it took when more keys come in the same moment", async () => {
    net.delay = 900;
    await open();
    await typeIn(right(0));
    await act(async () => {
      for (const name of ["Enter", "Backspace", "5"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
    expect(box()).toBe(right(0));
    await tick(FACTS_SHOW_NEXT_MS);
    await typeIn(right(1));
    await act(async () => {
      for (const name of ["Enter", "Backspace", "5", "Enter"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
    expect(box()).toBe(right(1));
    await tick(5000);
    expect(saved()).toEqual(rights(2));
  });

  it("takes an Enter pressed in the moment the reply arrives, once and for the right fact", async () => {
    net.delay = 800;
    await open();
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await typeIn(right(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800 - FACTS_SHOW_NEXT_MS);
      for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await tick(5000);
    expect(saved()).toEqual(rights(2));
    expect(answersSent().map(({ body }) => body?.factId)).toEqual([drawn[0].id, drawn[1].id]);
  });
});

describe("a warm-up whose answers cannot be saved", () => {
  it("stops the child on the same screen as always when a save fails at once, and never flashes the next fact", async () => {
    await open();
    net.state = "down";
    await answer(0);
    expect(alert()).toBe(UNCHECKED);
    await tick(5000);
    expect(prompt()).toBeNull();
    expect(padOpen()).toBe(false);
    expect(sent).toHaveLength(3);
    net.state = "up";
    await click(/Try again/);
    expect(showing()).toBe(shownAs(0));
    await click(/Try again/);
    expect(saved()).toEqual(rights(1));
    expect(showing()).toBe(shownAs(1));
  });

  it("does not show the next fact while it checks on a refused save", async () => {
    await open();
    const busy = async () => new Response(JSON.stringify({ error: "busy" }), { status: 503 });
    vi.mocked(fetch).mockImplementationOnce(busy).mockImplementationOnce(busy);
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS + 10);
    expect(showing()).toBe(shownAs(0));
    await tick(100);
    expect(alert()).toBe(UNCHECKED);
    await click(/Try again/);
    expect(saved()).toEqual(rights(1));
  });

  it("stops the child after 20 seconds of no reply, keeps the answer typed behind it, and Try again saves both once and in order", async () => {
    await open();
    net.state = "hang";
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1);
    await tick(FACTS_RECOVERY_LIMIT_MS - 1000 - FACTS_SHOW_NEXT_MS - 1);
    expect(alert()).toBeNull();
    await tick(1);
    expect(alert()).toBe(UNCHECKED);
    expect(prompt()).toBeNull();
    net.state = "up";
    net.delay = 100;
    await click(/Try again/);
    await tick(100);
    expect(showing()).toBe(shownAs(0));
    expect(box()).toBe(right(0));
    await click(/Try again/);
    await tick(1000);
    expect(saved()).toEqual(rights(2));
    expect(answersSent().map(({ body }) => body?.factId)).toEqual([drawn[0].id, drawn[0].id, drawn[1].id]);
    expect(alert()).toBeNull();
    expect(showing()).toBe(shownAs(2));
    expect(padOpen()).toBe(true);
  });

  it("gives back what the child had half typed, and times that fact from when it shows again", async () => {
    await open();
    net.state = "hang";
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await key("1");
    await tick(FACTS_RECOVERY_LIMIT_MS);
    net.state = "up";
    await click(/Try again/);
    await click(/Try again/);
    expect(showing()).toBe(shownAs(1));
    expect(box()).toBe("1");
    await key("Backspace");
    await answer(1, 700);
    await tick(0);
    expect(saved()).toEqual(rights(2));
    expect(answersSent().at(-1)?.body?.browserMs).toBe(700);
  });

  it("sends each answer once when the first reply was lost after the server saved it", async () => {
    net.delay = 1000;
    await open();
    net.loseReplies = true;
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(200);
    net.loseReplies = false;
    await tick(5000);
    expect(alert()).toBeNull();
    expect(saved()).toEqual(rights(2));
    expect(answersSent().map(({ body }) => body?.factId)).toEqual([drawn[0].id, drawn[1].id]);
  });

  it("counts an answer once when its first copy reaches the server after the second", async () => {
    await open();
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const late: Sent = { path: String(url), method: "POST", at: performance.now(), body: JSON.parse(String(init!.body)) };
      sent.push(late);
      setTimeout(() => serve(late), 1500);
      await wait(600);
      throw new TypeError("offline");
    });
    await answer(0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(400);
    expect(saved()).toEqual([]);
    await click(/Try again/);
    await tick(3000);
    expect(saved()).toEqual(rights(2));
    expect(showing()).toBe(shownAs(2));
  });
});

describe("a warm-up that ends with an answer still waiting", () => {
  it("saves both answers when the first reply comes before the server's time is up", async () => {
    net.delay = 1000;
    await open();
    await tick(118_200 - serverMs());
    await answer(0, 0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 400);
    await tick(10_000);
    expect(saved()).toEqual(rights(2));
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });

  it("says the last answer was not saved when the first reply says the time is up", async () => {
    await open();
    net.delay = 3000;
    await tick(118_700 - serverMs());
    await answer(0, 0);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(10_000);
    expect(saved()).toEqual(rights(1));
    expect(text()).toContain("Warm-up done.");
    expect(host.querySelector('.pv2-question-note[role="status"]')?.textContent).toBe("Your last answer wasn't saved.");
  });

  it("shows no new fact and takes no key after zero", async () => {
    await open();
    net.delay = 1000;
    await tick(119_900 - serverMs());
    await answer(0, 0);
    await tick(FACTS_SHOW_NEXT_MS + 50);
    expect(prompt()).toBeNull();
    await typeIn(right(1));
    await key("Enter");
    await tick(5000);
    expect(answersSent()).toHaveLength(1);
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });

  it("waits for the server when the list has no next fact, and stops there", async () => {
    session = { ...session, rules: { ...session.rules, maxAnswers: 2 } };
    net.delay = 600;
    await open();
    await answer(0);
    await tick(600);
    await answer(1);
    await tick(400);
    expect(showing()).toBe(shownAs(1));
    expect(box()).toBe(right(1));
    expect(padOpen()).toBe(false);
    await tick(2000);
    expect(saved()).toEqual(rights(2));
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });
});

describe("a warm-up the server knows better", () => {
  it("jumps to the server's fact when another tab has answered further, keeping that tab's answers", async () => {
    net.delay = 1000;
    await open();
    for (const response of ["1", "2", "3"]) answerOnServer(response);
    await answer(0, 100);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(5000);
    expect(saved()).toEqual(["1", "2", "3"]);
    expect(showing()).toBe(shownAs(3));
    expect(box()).toBe("");
    await answer(3);
    await tick(1000);
    expect(saved()).toEqual(["1", "2", "3", right(3)]);
  });

  it("does not send an Enter pressed in the moment the reply moves to another fact", async () => {
    net.delay = 1000;
    await open();
    for (const response of ["1", "2", "3"]) answerOnServer(response);
    await answer(0, 100);
    await tick(FACTS_SHOW_NEXT_MS);
    await typeIn(right(1));
    await act(async () => {
      for (let left = 5000; left > 0 && sent.length < 3; left -= 1) await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(1000);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(showing()).toBe(shownAs(3));
    expect(box()).toBe("");
    await tick(3000);
    expect(answersSent()).toHaveLength(1);
    expect(saved()).toEqual(["1", "2", "3"]);
  });

  it("does not say an answer was lost when another tab gave it and ended the warm-up", async () => {
    net.delay = 1000;
    await open();
    answerOnServer("1");
    answerOnServer("2");
    session = endFacts(session, serverMs());
    await answer(0, 100);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(5000);
    expect(saved()).toEqual(["1", "2"]);
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });

  it("shows the server's fact and drops the waiting answer when the next fact is not the one it listed", async () => {
    await open();
    net.delay = 1000;
    const other = { id: "f1-9x9", a: 9, op: "×", b: 9 };
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const view = await (await network(String(url), init!)).json();
      return new Response(JSON.stringify({ ...view, facts: [other, ...view.facts.slice(1)] }));
    });
    await answer(0, 100);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await tick(2000);
    expect(showing()).toBe("9 × 9 =");
    expect(box()).toBe("");
    expect(padOpen()).toBe(true);
    expect(answersSent()).toHaveLength(1);
  });

  it("sends nothing more after the page is left, and a reload asks again from the first unsaved fact", async () => {
    net.delay = 1000;
    await open();
    await answer(0, 100);
    await tick(FACTS_SHOW_NEXT_MS);
    await answer(1, 100);
    await close();
    const requests = sent.length;
    await tick(60_000);
    expect(sent).toHaveLength(requests);
    const count = session.answers.length;
    expect(count).toBeLessThan(2);
    await open("resume");
    expect(showing()).toBe(shownAs(count));
    await answer(count, 100);
    await tick(1000);
    expect(saved()).toEqual(rights(count + 1));
  });
});
