// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawFacts, endFacts, factsView, startFacts, submitFact, type FactsSession } from "@/lib/assessment-v2/facts";
import { FACTS_RECOVERY_LIMIT_MS, PlacementFacts } from "./placement-v2-facts";
import { END_UNCHECKED, FACTS_AHEAD_LIMIT, STILL_SAVING, WAIT_FOR_SAVING } from "./placement-v2-facts-recovery";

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

describe("the facts warm-up on a real network", () => {
  it("shows the next fact at once and sends the answers in order, one at a time, each with the last reply's token", async () => {
    net.delay = 1400;
    await open();
    for (let i = 0; i < 6; i++) await answer(i, i === 0 ? 1000 : 900);
    expect(saved().length).toBeLessThan(5);
    expect(showing()).toBe(shownAs(6));
    await tick(20_000);
    expect(saved()).toEqual(rights(6));
    expect(mostInFlight).toBe(1);
    expect(answersSent().map(({ body }) => body?.answerToken)).toEqual(Array.from({ length: 6 }, (_, i) => tokenAt(i)));
    expect(answersSent().map(({ body }) => body?.browserMs)).toEqual([1000, 900, 900, 900, 900, 900]);
    expect(sent).toHaveLength(7);
    expect(alert()).toBeNull();
  });

  it("moves focus to the new fact at once, and a late reply neither moves focus, clears typing nor speaks", async () => {
    net.delay = 800;
    await open();
    await answer(0);
    const second = prompt();
    expect(document.activeElement).toBe(second);
    await key(right(1)[0]);
    await tick(800);
    expect(saved()).toEqual(rights(1));
    expect(prompt()).toBe(second);
    expect(document.activeElement).toBe(second);
    expect(box()).toBe(right(1)[0]);
    expect(alert()).toBeNull();
    expect(host.querySelector('p[role="status"]')).toBeNull();
  });

  it("scores the child's own pace, the same on a fast and a slow link", async () => {
    const paces: number[][] = [];
    for (const delay of [40, 400, 900]) {
      session = startFacts({ grade: GRADE, seed: SEED });
      startedAt = -1;
      net.delay = delay;
      await open();
      for (let i = 0; i < 5; i++) await answer(i);
      await tick(5000);
      paces.push(session.answers.slice(1).map(({ atMs }, i) => atMs - session.answers[i].atMs));
      await close();
    }
    expect(paces).toEqual([[1000, 1000, 1000, 1000], [1000, 1000, 1000, 1000], [1000, 1000, 1000, 1000]]);
  });

  it("takes one answer from a double tap on Submit and from repeated Enter keys", async () => {
    net.delay = 300;
    await open();
    await typeIn(right(0));
    await act(async () => {
      const submit = button(/Submit/)!;
      submit.click();
      submit.click();
    });
    for (let i = 0; i < 5; i++) await key("Enter");
    expect(showing()).toBe(shownAs(1));
    await typeIn(right(1));
    await act(async () => {
      for (let i = 0; i < 3; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(showing()).toBe(shownAs(2));
    await tick(3000);
    expect(saved()).toEqual(rights(2));
    expect(answersSent()).toHaveLength(2);
  });

  it("holds at most five unsaved answers, then waits on the last one as it always did", async () => {
    await open();
    net.state = "hang";
    for (let i = 0; i < FACTS_AHEAD_LIMIT; i++) await answer(i);
    expect(showing()).toBe(shownAs(FACTS_AHEAD_LIMIT - 1));
    expect(box()).toBe(right(FACTS_AHEAD_LIMIT - 1));
    expect(padOpen()).toBe(false);
    await act(async () => {
      for (let i = 0; i < 3; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(answersSent()).toHaveLength(1);
    await tick(FACTS_RECOVERY_LIMIT_MS);
    net.state = "up";
    await click(/Try again/);
    expect(saved()).toEqual(rights(FACTS_AHEAD_LIMIT));
    expect(showing()).toBe(shownAs(FACTS_AHEAD_LIMIT));
    expect(padOpen()).toBe(true);
  });

  it("does not take a second copy of the same press while the last fact waits for its reply", async () => {
    net.delay = 5000;
    await open();
    for (let i = 0; i < FACTS_AHEAD_LIMIT - 1; i++) await answer(i, 500);
    await typeIn(right(FACTS_AHEAD_LIMIT - 1));
    await act(async () => {
      const submit = button(/Submit/)!;
      submit.click();
      submit.click();
    });
    await tick(40_000);
    expect(saved()).toEqual(rights(FACTS_AHEAD_LIMIT));
  });
});

describe("a warm-up whose answers cannot be saved", () => {
  it("tells the child at once, keeps them going through five seconds offline, and saves everything in order", async () => {
    await open();
    await answer(0);
    net.state = "down";
    await answer(1);
    expect(alert()).toBe(STILL_SAVING);
    const notice = host.querySelector('[role="alert"]');
    expect(showing()).toBe(shownAs(2));
    expect(document.activeElement).toBe(prompt());
    expect(button(/End warm-up/)?.disabled).toBe(false);
    for (let i = 2; i < 5; i++) await answer(i, 1200);
    expect(host.querySelector('[role="alert"]')).toBe(notice);
    await tick(1400);
    net.state = "up";
    const front = prompt();
    await tick(2000);
    expect(alert()).toBeNull();
    expect(prompt()).toBe(front);
    expect(document.activeElement).toBe(front);
    expect(saved()).toEqual(rights(5));
    await answer(5);
    await tick(0);
    expect(saved()).toEqual(rights(6));
  });

  it("stops the child 20 seconds after the first unsaved answer, and Try again saves the answers after 30 seconds offline", async () => {
    await open();
    net.state = "down";
    await answer(0);
    const answeredAt = performance.now();
    for (let i = 1; i < 4; i++) await answer(i, 3000);
    await tick(FACTS_RECOVERY_LIMIT_MS - 9000 - 1);
    expect(performance.now() - answeredAt).toBe(FACTS_RECOVERY_LIMIT_MS - 1);
    expect(alert()).toBe(STILL_SAVING);
    expect(padOpen()).toBe(true);
    await tick(1);
    expect(alert()).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
    expect(padOpen()).toBe(false);
    const requests = sent.length;
    expect(requests).toBeLessThanOrEqual(12);
    expect(sent.at(-1)!.at - answeredAt).toBeLessThan(FACTS_RECOVERY_LIMIT_MS);
    await tick(10_000);
    expect(sent).toHaveLength(requests);
    await click(/Try again/);
    expect(alert()).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
    expect(padOpen()).toBe(false);
    net.state = "up";
    net.delay = 500;
    await click(/Try again/);
    expect(text()).toContain("Checking…");
    await tick(3000);
    expect(saved()).toEqual(rights(4));
    expect(alert()).toBeNull();
    expect(showing()).toBe(shownAs(4));
    expect(padOpen()).toBe(true);
  });

  it("asks the child to wait, not to keep going, once five answers are unsaved, and goes on when they are saved", async () => {
    await open();
    net.state = "down";
    for (let i = 0; i < FACTS_AHEAD_LIMIT; i++) {
      await answer(i);
      expect(alert()).toBe(i < FACTS_AHEAD_LIMIT - 1 ? STILL_SAVING : WAIT_FOR_SAVING);
    }
    expect(padOpen()).toBe(false);
    net.state = "up";
    await tick(5000);
    expect(alert()).toBeNull();
    expect(saved()).toEqual(rights(FACTS_AHEAD_LIMIT));
    expect(showing()).toBe(shownAs(FACTS_AHEAD_LIMIT));
    expect(document.activeElement).toBe(prompt());
    expect(padOpen()).toBe(true);
  });

  it("stops the child at 20 seconds when the server never replies, as it did for one answer", async () => {
    await open();
    net.state = "hang";
    await answer(0);
    await answer(1);
    await tick(FACTS_RECOVERY_LIMIT_MS - 1001);
    expect(alert()).toBeNull();
    await tick(1);
    expect(alert()).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
  });

  it("gives up for good at the end of the time and still opens Question 1", async () => {
    await open();
    await tick(90_000);
    net.state = "down";
    await answer(0);
    await answer(1);
    await tick(40_000);
    expect(alert()).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
    expect(sent.length).toBeLessThan(20);
    const requests = sent.length;
    await tick(120_000);
    expect(sent).toHaveLength(requests);
    net.state = "up";
    await click(/Go to Question 1/);
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("sends an answer once when its reply was lost after the server saved it", async () => {
    await open();
    net.loseReplies = true;
    await answer(0);
    expect(saved()).toEqual(rights(1));
    expect(alert()).toBe(STILL_SAVING);
    net.loseReplies = false;
    await answer(1);
    await tick(3000);
    expect(alert()).toBeNull();
    expect(saved()).toEqual(rights(2));
    expect(answersSent().map(({ body }) => body?.factId)).toEqual([drawn[0].id, drawn[1].id]);
  });

  it("counts an answer once when the first copy reaches the server after the second", async () => {
    await open();
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      const late: Sent = { path: String(url), method: "POST", at: performance.now(), body: JSON.parse(String(init!.body)) };
      sent.push(late);
      setTimeout(() => serve(late), 1500);
      throw new TypeError("offline");
    });
    await answer(0);
    expect(alert()).toBe(STILL_SAVING);
    expect(saved()).toEqual([]);
    await answer(1);
    await tick(400);
    expect(saved()).toEqual(rights(2));
    await answer(2);
    await tick(2000);
    expect(saved()).toEqual(rights(3));
    expect(alert()).toBeNull();
    expect(answersSent().map(({ body }) => body?.factId)).toEqual([drawn[0].id, ...drawn.slice(0, 3).map(({ id }) => id)]);
  });

  it("keeps the answer and the child's place when the server is busy and refuses it", async () => {
    await open();
    vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({ error: "busy" }), { status: 503 }));
    await answer(0);
    expect(alert()).toBe(STILL_SAVING);
    expect(showing()).toBe(shownAs(1));
    await answer(1);
    await tick(1000);
    expect(alert()).toBeNull();
    expect(saved()).toEqual(rights(2));
  });
});

describe("a warm-up that ends with answers still waiting", () => {
  it.each([
    [1, "Your last answer wasn't saved."],
    [2, "Your last 2 answers weren't saved."],
  ])("saves the answers typed before zero that reach the server inside its late margin, and says %i was not saved", async (unsaved, line) => {
    net.delay = 1500;
    await open();
    await tick(116_000 - serverMs());
    for (let i = 0; i < 3 + unsaved; i++) await answer(i, unsaved === 1 ? 600 : 500);
    expect(serverMs()).toBeLessThan(120_000);
    await tick(10_000);
    expect(session.answers.at(-1)!.atMs).toBeGreaterThan(120_000);
    expect(saved()).toEqual(rights(3));
    expect(text()).toContain("Warm-up done.");
    expect(host.querySelector('.pv2-question-note[role="status"]')?.textContent).toBe(line);
  });

  it("takes nothing after zero", async () => {
    net.delay = 1000;
    await open();
    await tick(118_000);
    await answer(0, 0);
    await tick(1000);
    await typeIn(right(1));
    await key("Enter");
    await tick(5000);
    expect(answersSent()).toHaveLength(1);
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });

  it("saves the waiting answers before it ends the warm-up early", async () => {
    net.delay = 1500;
    await open();
    for (let i = 0; i < 3; i++) await answer(i, 500);
    await click(/End warm-up/);
    expect(padOpen()).toBe(false);
    expect(button(/End warm-up/)?.disabled).toBe(true);
    await tick(10_000);
    expect(saved()).toEqual(rights(3));
    expect(session.endedMs).not.toBeNull();
    expect(sent.map(({ path }) => path.split("/facts")[1])).toEqual(["", "/answers", "/answers", "/answers", "/end"]);
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toMatch(/saved/);
  });

  it("does not end the warm-up over answers it could not save", async () => {
    await open();
    net.state = "down";
    await answer(0);
    await answer(1);
    await click(/End warm-up/);
    expect(alert()).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
    expect(sent.some(({ path }) => path.endsWith("/end"))).toBe(false);
    net.state = "up";
    await click(/Try again/);
    expect(saved()).toEqual(rights(2));
    expect(session.endedMs).toBeNull();
    expect(text()).not.toContain(END_UNCHECKED);
  });

  it("waits for the server when the list has no next fact, and stops there", async () => {
    session = { ...session, rules: { ...session.rules, maxAnswers: 2 } };
    net.delay = 600;
    await open();
    await answer(0);
    await answer(1);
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
    answerOnServer("1");
    answerOnServer("2");
    answerOnServer("3");
    await answer(0, 100);
    await answer(1, 100);
    await tick(5000);
    expect(saved()).toEqual(["1", "2", "3"]);
    expect(showing()).toBe(shownAs(3));
    await answer(3);
    await tick(1000);
    expect(saved()).toEqual(["1", "2", "3", right(3)]);
  });

  it("keeps the child where they are when the other tab is behind them, and sends only what is missing", async () => {
    net.delay = 1000;
    await open();
    answerOnServer("1");
    for (let i = 0; i < 3; i++) await answer(i, 100);
    const front = prompt();
    await tick(5000);
    expect(saved()).toEqual(["1", right(1), right(2)]);
    expect(prompt()).toBe(front);
    expect(showing()).toBe(shownAs(3));
  });

  it("shows the server's fact and drops the waiting answers when the next fact is not the one it listed", async () => {
    await open();
    net.delay = 1000;
    const replyWith = vi.mocked(fetch);
    const other = { id: "f1-9x9", a: 9, op: "×", b: 9 };
    replyWith.mockImplementationOnce(async (url, init) => {
      const reply = await network(String(url), init!);
      const view = await reply.json();
      return new Response(JSON.stringify({ ...view, facts: [other, ...view.facts.slice(1)] }));
    });
    await answer(0, 100);
    await answer(1, 100);
    await tick(2000);
    expect(showing()).toBe("9 × 9 =");
    expect(box()).toBe("");
    expect(padOpen()).toBe(true);
    expect(answersSent()).toHaveLength(1);
  });

  it("asks the fact again instead of sending in a loop when a reply says the answer was not taken", async () => {
    await open();
    net.delay = 100;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const call = { path: String(url), method: init?.method ?? "GET", at: performance.now(), body: null };
      sent.push(call);
      await wait(100);
      return new Response(JSON.stringify(viewNow()));
    });
    await answer(0);
    await tick(3000);
    expect(answersSent()).toHaveLength(1);
    expect(showing()).toBe(shownAs(0));
    expect(padOpen()).toBe(true);
  });

  it("says how many answers were not saved when another tab ended the warm-up", async () => {
    net.delay = 1000;
    await open();
    await tick(1000);
    session = endFacts(session, serverMs());
    await answer(0, 100);
    await answer(1, 100);
    await tick(5000);
    expect(text()).toContain("Warm-up done.");
    expect(text()).toContain("Your last 2 answers weren't saved.");
  });

  it("sends nothing more after the page is left, and a reload asks again from the first unsaved fact", async () => {
    net.delay = 1000;
    await open();
    for (let i = 0; i < 3; i++) await answer(i, 100);
    await close();
    const requests = sent.length;
    await tick(60_000);
    expect(sent).toHaveLength(requests);
    const count = session.answers.length;
    expect(count).toBeLessThan(3);
    await open("resume");
    expect(showing()).toBe(shownAs(count));
    await answer(count, 100);
    await tick(1000);
    expect(saved()).toEqual(rights(count + 1));
  });

  it("stops trying again when the page is left while offline", async () => {
    await open();
    net.state = "down";
    await answer(0);
    await close();
    const requests = sent.length;
    await tick(60_000);
    expect(sent).toHaveLength(requests);
  });
});
