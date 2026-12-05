// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localChildNameKey } from "@/lib/assessment-v2-attempt/resume-client";
import type { AttemptV2View, PublicQuestionV2 } from "@/lib/assessment-v2-attempt/types";
import { PlacementTestV2, SAVE_FAILED, type PlacementTestProps } from "@/components/placement-v2";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "t".repeat(43);
type Form = PublicQuestionV2["form"];

const question = (n: number, form: Form = "number"): PublicQuestionV2 => ({
  levelId: "L5", topicId: "5-1", question: { id: `q-${n}`, prompt: `Question ${n}` }, form, boxesCount: form === "number" ? 1 : 2, lowestTerms: false,
});
const asking = (n: number, form: Form = "number", left = 18): AttemptV2View => ({
  status: "in_progress", attemptId: ID, grade: 5, answeredCount: n - 1, questionsLeft: left, resumeUntil: "2026-12-05T17:00:00.000Z", question: question(n, form),
});
const finished = { status: "completed", attemptId: ID, grade: 5, answeredCount: 20, completedAt: "2026-12-04T18:00:00.000Z", result: {} } as unknown as AttemptV2View;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Call { url: string; method: string; body: unknown; auth: string | null; signal?: AbortSignal | null }
let calls: Call[];
/** The server's next answers to an answer, in order; with none left, the next question of the same form. */
let answers: ((call: Call) => Promise<Response> | Response)[];
let reads: AttemptV2View[];
let forms: Form[];

function server() {
  calls = [];
  answers = [];
  reads = [];
  forms = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, auth: (init.headers as Record<string, string>)?.Authorization ?? null, signal: init.signal };
    calls.push(call);
    if (url === "/api/assessment-v2/attempts") return json({ ...asking(1, forms[0]), token: TOKEN }, 201);
    if (url.endsWith("/answers")) {
      const next = answers.shift();
      if (next) return next(call);
      const n = calls.filter((c) => c.url.endsWith("/answers")).length + 1;
      return json(asking(n, forms[n - 1] ?? "number", 18 - n + 1));
    }
    if (url.endsWith("/resume-link")) return json({ ok: true, resumeUntil: "2026-12-05T17:00:00.000Z" });
    return json(reads.shift());
  }));
}

let root: Root;
let host: HTMLElement;

const render = (props: PlacementTestProps) => act(async () => root.render(createElement(PlacementTestV2, props)));
const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string | RegExp) => {
  const found = buttons().find((b) => (typeof label === "string" ? b.textContent?.trim() === label || b.getAttribute("aria-label") === label : label.test(b.textContent ?? "")));
  if (!found) throw new Error(`no button ${label}: ${buttons().map((b) => b.textContent).join(" | ")}`);
  return found;
};
const click = (label: string | RegExp) => act(async () => button(label).click());
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (...keys: string[]) => keys.reduce<Promise<void>>((done, key) => done.then(() => act(async () => [...host.querySelectorAll<HTMLButtonElement>(".pv2-pad button")].find((b) => b.textContent === key || b.getAttribute("aria-label") === key)!.click())), Promise.resolve());
const keydown = async (key: string, target: HTMLElement = document.body) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => target.dispatchEvent(event));
  return event;
};
const submit = () => button(/Submit/);
const prompt = () => host.querySelector(".pv2-question")?.textContent;
const activeBox = () => host.querySelector(".pv2-box.is-on")?.getAttribute("aria-label");
const alertShown = () => host.querySelector('[role="alert"]')?.textContent ?? null;

/** A new test through Start and Rules to its first question. */
async function startTest({ phone = false, name = "Asha" } = {}) {
  await render({ mode: "new", phone });
  await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, name);
  await click("5");
  await click(/^Continue/);
  await click(/I understand/);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  localStorage.clear();
  server();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Start and Rules", () => {
  it("asks only the first name and the grade, with what to expect and no stated time (D3)", async () => {
    await render({ mode: "new", phone: false });
    expect(button(/^Continue/).disabled).toBe(true);
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
    await click("7");
    expect(button(/^Continue/).textContent).toBe("Continue for Asha →");
    expect(button(/^Continue/).disabled).toBe(false);
    const steps = [...host.querySelectorAll(".pv2-steps li")].map((li) => [...li.querySelectorAll("strong, span:not(.pv2-num)")].map((n) => n.textContent));
    expect(steps).toEqual([["2-minute warm-up", "Quick facts like 7 × 8 to get started"], ["Adaptive math questions"], ["Parent placement report"]]);
    expect(text()).toContain("Best on a computer or tablet.");
    expect(text()).not.toMatch(/Calm fact warm-up|\d+\s*minutes|\d+\s*min\b/);
  });

  it.each([
    [false, 3],
    [true, 2],
  ])("shows the rules card with plain top-bar text on a phone: %s, %i rows (D2, D4)", async (phone, rows) => {
    await render({ mode: "new", phone });
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
    await click("5");
    await click(/^Continue/);
    expect(host.querySelector(".pv2-top-meta")?.textContent).toBe("Asha · Grade 5");
    const shown = [...host.querySelectorAll(".pv2-rules-row p")].map((p) => p.textContent);
    expect(shown).toHaveLength(rows);
    expect(shown[0]).toBe("Do this on your own, with no help and no outside tools (AI or a calculator). If you do not take this test properly, you will be placed at the wrong level.");
    expect(shown[1]).toBe("Use scrap paper or work it out in your head.");
    if (!phone) expect(shown[2]).toBe("You can also type your answers on a keyboard.");
    expect(button(/I understand/).textContent).toBe("I understand. Start the warm-up →");
  });

  it("starts the attempt with the grade only, keeps the name on this device, and opens the first question", async () => {
    await startTest();
    const start = calls.find((c) => c.url === "/api/assessment-v2/attempts")!;
    expect(start.body).toEqual({ grade: 5 });
    expect(localStorage.getItem(localChildNameKey(ID))).toBe("Asha");
    expect(window.location.pathname + window.location.search).toBe(`/start/resume?attempt=${ID}&token=${TOKEN}`);
    expect(prompt()).toBe("Question 1");
  });
});

describe("a question", () => {
  it("has a pad with digits, a decimal point, minus and delete, and allows Submit only with every box filled (D5)", async () => {
    forms = ["fraction"];
    await startTest();
    const labels = [...host.querySelectorAll(".pv2-pad button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(labels).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "Decimal point", "Minus sign", "Delete", "Submit →"]);
    expect(host.querySelectorAll(".pv2-box")).toHaveLength(2);
    expect(submit().disabled).toBe(true);
    await press("3");
    expect(submit().disabled).toBe(true);
    await keydown("ArrowDown");
    await press("Minus sign");
    expect(submit().disabled).toBe(true);
    await press("Delete", "4");
    expect(submit().disabled).toBe(false);
    await act(async () => submit().click());
    expect(calls.at(-1)!.body).toMatchObject({ questionId: "q-1", boxes: ["3", "4"] });
    expect(calls.at(-1)!.auth).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    ["ArrowDown", "bottom number"],
    ["ArrowRight", "bottom number"],
    ["ArrowUp", "bottom number"],
    ["ArrowLeft", "bottom number"],
  ])("switches boxes with %s on a two-box question and never moves the page (D6)", async (key, after) => {
    forms = ["fraction"];
    await startTest();
    expect(activeBox()).toBe("top number, empty");
    const event = await keydown(key);
    expect(event.defaultPrevented).toBe(true);
    expect(activeBox()).toBe(`${after}, empty`);
    await keydown(key);
    expect(activeBox()).toBe("top number, empty");
    await keydown("7");
    expect(activeBox()).toBe("top number: 7");
  });

  it("leaves the arrow keys alone on a one-box question", async () => {
    await startTest();
    expect((await keydown("ArrowDown")).defaultPrevented).toBe(false);
  });

  it.each([
    [0, true],
    [1, true],
    [3, false],
    [4, false],
  ])("after %i two-box questions shows the box hint: %s, and always keeps it for screen readers (D7)", async (before, visible) => {
    forms = [...Array(before).fill("quotient_remainder"), "fraction"];
    await startTest();
    for (let n = 1; n <= before; n++) {
      await press("1");
      await keydown("ArrowRight");
      await press("2");
      await act(async () => submit().click());
    }
    expect(prompt()).toBe(`Question ${before + 1}`);
    const hint = host.querySelector('[data-part="box-hint"]')!;
    expect(hint.getAttribute("aria-live")).toBe("polite");
    expect(hint.className).toBe(visible ? "pv2-hint" : "pv2-sr");
    expect(hint.textContent).toBe("Now typing the top number. Press any arrow key to switch boxes.");
  });

  it("says how many questions are left with 12 dots, and nothing about a keyboard, a pill or a review (D2, D4, D8)", async () => {
    await startTest();
    expect(host.querySelector(".pv2-left")?.textContent).toBe("18 questions left");
    expect(host.querySelectorAll(".pv2-dots i")).toHaveLength(12);
    expect(text()).not.toMatch(/keyboard|about \d+/i);
    expect(host.querySelector('[class*="pill"], canvas, audio')).toBeNull();
    expect(buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim()).filter((l) => !/^\d$|^answer/.test(l ?? ""))).toEqual(["Decimal point", "Minus sign", "Delete", "Submit →", "Email me a link to finish later"]);
  });

  it("shows only the box name on a phone", async () => {
    forms = ["fraction"];
    await startTest({ phone: true });
    expect(host.querySelector('[data-part="box-hint"]')!.textContent).toBe("Now typing the top number.");
  });
});

describe("saving an answer", () => {
  it("gives up on a save that hangs after the time limit, and only the child's next press tries again", async () => {
    await startTest();
    answers.push((call) => new Promise<Response>((_, reject) => call.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))), () => json(asking(2)));
    await press("9");
    await act(async () => submit().click());
    expect(submit().disabled).toBe(true);
    await act(async () => vi.advanceTimersByTime(44_000));
    expect(alertShown()).toBeNull();
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(alertShown()).toBe(SAVE_FAILED);
    expect(submit().disabled).toBe(false);
    const sent = calls.length;
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(calls).toHaveLength(sent);
    expect(host.querySelector(".pv2-box")?.textContent).toBe("9");
    await act(async () => submit().click());
    expect(prompt()).toBe("Question 2");
    expect(alertShown()).toBeNull();
  });

  it("keeps the answer after a failed save and sends nothing by itself", async () => {
    await startTest();
    answers.push(() => json({ error: "store_failed", message: "The test cannot be saved right now." }, 503));
    await press("4", "2");
    await act(async () => submit().click());
    expect(alertShown()).toBe(SAVE_FAILED);
    expect(prompt()).toBe("Question 1");
    expect(host.querySelector(".pv2-box")?.textContent).toBe("42");
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(calls.filter((c) => c.url.endsWith("/answers"))).toHaveLength(1);
  });

  it("shows the server's sentence for an answer it cannot mark", async () => {
    forms = ["fraction"];
    await startTest();
    answers.push(() => json({ error: "bad_request", message: "The bottom number cannot be 0." }, 400));
    await press("3");
    await keydown("ArrowDown");
    await press("0");
    await act(async () => submit().click());
    expect(alertShown()).toBe("The bottom number cannot be 0.");
  });

  it("reads the attempt once when the answer was already stored, and carries on from there", async () => {
    await startTest();
    answers.push(() => json({ error: "already_answered", message: "This question is already answered." }, 409));
    reads.push(asking(2));
    await press("5");
    await act(async () => submit().click());
    expect(calls.map((c) => c.method).slice(-2)).toEqual(["POST", "GET"]);
    expect(prompt()).toBe("Question 2");
  });

  it("shows the expired notice when the 24 hours have passed", async () => {
    await startTest();
    answers.push(() => json({ error: "expired", message: "This test has expired. Start a new one." }, 410));
    await press("5");
    await act(async () => submit().click());
    expect(text()).toContain("This test has expired.");
  });
});

describe("the end", () => {
  it("celebrates with the child's name and sends the screen back to the parent (D9)", async () => {
    await startTest();
    answers.push(() => json(finished));
    await press("5");
    await act(async () => submit().click());
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job, Asha. You did it!");
    expect(host.querySelector(".pv2-end-copy")?.textContent).toBe("Hand the screen back to your parent now.");
    expect(text()).not.toMatch(/Grade \d+ finished/);
    expect(host.querySelector('[class*="pill"]')).toBeNull();
  });

  it("celebrates without a name when this device has none", async () => {
    await render({ mode: "resume", phone: false, attemptId: ID, token: TOKEN, initial: finished });
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job. You did it!");
  });
});

describe("resuming", () => {
  it("goes straight to the next question when this device keeps the name", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await render({ mode: "resume", phone: false, attemptId: ID, token: TOKEN, initial: asking(6) });
    expect(prompt()).toBe("Question 6");
  });

  it("asks the first name again on another device, keeps it there, then shows the question", async () => {
    await render({ mode: "resume", phone: false, attemptId: ID, token: TOKEN, initial: asking(6) });
    expect(prompt()).toBeUndefined();
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Kai");
    await click("Continue for Kai →");
    expect(localStorage.getItem(localChildNameKey(ID))).toBe("Kai");
    expect(prompt()).toBe("Question 6");
  });
});

describe("email me a link to finish later", () => {
  async function sendLink() {
    await click("Email me a link to finish later");
    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    await type(email, "parent@example.com");
    // Digits typed into the email field stay there: the answer box does not take them.
    expect((await keydown("5", email)).defaultPrevented).toBe(false);
    await act(async () => email.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it("sends the address once with the attempt token", async () => {
    await startTest();
    await sendLink();
    expect(calls.at(-1)).toMatchObject({ url: `/api/assessment-v2/attempts/${ID}/resume-link`, method: "POST", body: { email: "parent@example.com" }, auth: `Bearer ${TOKEN}` });
    expect(text()).toContain("Link sent to parent@example.com. It opens the test where you stopped.");
  });

  it("shows the server's refusal and sends nothing more by itself", async () => {
    await startTest();
    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "rate_limited", message: "We cannot send another link right now." }, 429));
    await sendLink();
    expect(alertShown()).toBe("We cannot send another link right now.");
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/resume-link"))).toHaveLength(1);
  });
});
