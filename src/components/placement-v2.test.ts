// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localChildNameKey, tabTokenKey } from "@/lib/assessment-v2-attempt/resume-client";
import { GOAL_QUESTIONS } from "@/lib/child-goals";
import type { ResumeOpening } from "@/lib/assessment-v2-attempt/test-client";
import { isTwoBox } from "@/lib/assessment-v2-attempt/test-screen";
import type { AttemptV2View, PublicQuestionV2 } from "@/lib/assessment-v2-attempt/types";
import { OPEN_FAILED, PlacementTestV2, SAVE_FAILED, TAB_NOT_KEPT, type PlacementTestProps } from "@/components/placement-v2";
import { CLAIM_FAILED } from "@/components/placement-v2-parent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));

const ID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "t".repeat(43);
type Form = PublicQuestionV2["form"];
type InProgress = Extract<AttemptV2View, { status: "in_progress" }>;

const question = (n: number, form: Form = "number"): PublicQuestionV2 => ({
  levelId: "L5", topicId: "5-1", question: { id: `q-${n}`, prompt: `Question ${n}` }, form, boxesCount: form === "number" ? 1 : 2, lowestTerms: false,
});
/** Question n; the two-box count is the server's, from the forms of the questions before it. */
const asking = (n: number, form: Form = "number", twoBoxAnswered = 0): InProgress => ({
  status: "in_progress", attemptId: ID, grade: 5, answeredCount: n - 1, twoBoxAnswered, resumeUntil: "2026-12-05T17:00:00.000Z", question: question(n, form),
});
const finished = { status: "completed", attemptId: ID, grade: 5, answeredCount: 20, completedAt: "2026-12-04T18:00:00.000Z", result: {} } as unknown as AttemptV2View;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Call { url: string; method: string; body: unknown; auth: string | null; signal?: AbortSignal | null }
let calls: Call[];
/** The server's next answers to an answer, in order; with none left, the next question of `forms`. */
let answers: ((call: Call) => Promise<Response> | Response)[];
let reads: (AttemptV2View | ((call: Call) => Promise<Response> | Response))[];
let forms: Form[];
/** The server's next answers to a report send, in order; with none left, the report is recorded and emailed. */
let claims: ((call: Call) => Promise<Response> | Response)[];
let reportReads: Response[];

/** The report the token view answers (a minimal view: the report card draws it without levels or gaps). */
const REPORT_VIEW = {
  attemptId: ID, childName: "Asha", grade: 5, dateLabel: "December 4, 2026", regionLabel: "British Columbia", status: "placed", verdict: "on",
  headline: "Level 5 looks like the right place for Asha to start.", subline: "Level 5 matches Asha's school grade (Grade 5).",
  workingLevelLabel: "Level 5", startTopicLabel: "Fractions", earlySignNote: null, whereText: "Asha starts at Level 5 with Fractions.",
  gaps: [], gapsNote: "No earlier gaps stood out below this starting point.", levelFacts: [], factsLine: "20 questions answered · about 9 min", reportOnlyNote: null,
};

/** Question n of a test whose question forms are `forms`. */
const nth = (n: number) => asking(n, forms[n - 1] ?? "number", forms.slice(0, n - 1).filter(isTwoBox).length);

function server() {
  calls = [];
  claims = [];
  reportReads = [];
  answers = [];
  reads = [];
  forms = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, auth: (init.headers as Record<string, string>)?.Authorization ?? null, signal: init.signal };
    calls.push(call);
    if (url === "/api/assessment-v2/attempts") return json({ ...nth(1), token: TOKEN }, 201);
    if (url.endsWith("/answers")) {
      const next = answers.shift();
      if (next) return next(call);
      return json(nth(calls.filter((c) => c.url.endsWith("/answers")).length + 1));
    }
    if (url.endsWith("/resume-link")) return json({ ok: true, resumeUntil: "2026-12-05T17:00:00.000Z" });
    if (url.includes("/report?delivery=")) return json({ email: "failed" });
    if (url.endsWith("/report") && call.method === "GET") return reportReads.shift() ?? json({ status: "found", view: REPORT_VIEW });
    if (url.endsWith("/report")) {
      const next = claims.shift();
      if (next) return next(call);
      return json({ path: "link", attemptId: ID, email: "sent" });
    }
    const read = reads.shift();
    return typeof read === "function" ? read(call) : json(read);
  }));
}

/** A request that never answers until its time limit aborts it. */
const hang = (call: Call) => new Promise<Response>((_, reject) => call.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));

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
const boxValues = () => [...host.querySelectorAll(".pv2-box")].map((b) => b.textContent);
const answerCalls = () => calls.filter((c) => c.url.endsWith("/answers"));
const resume = (opening: ResumeOpening, phone = false) => render({ mode: "resume", phone, opening });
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
  nav.push.mockReset();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  localStorage.clear();
  sessionStorage.clear();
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
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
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

  it("starts the attempt with the grade only, keeps the name on this device and the token in this tab, never in the address (S2)", async () => {
    await startTest();
    const start = calls.find((c) => c.url === "/api/assessment-v2/attempts")!;
    expect(start.body).toEqual({ grade: 5 });
    expect(localStorage.getItem(localChildNameKey(ID))).toBe("Asha");
    expect(sessionStorage.getItem(tabTokenKey(ID))).toBe(TOKEN);
    expect(window.location.pathname + window.location.search).toBe(`/start/resume?attempt=${ID}`);
    expect(window.location.href).not.toContain(TOKEN);
    expect(prompt()).toBe("Question 1");
    expect(text()).not.toContain(TAB_NOT_KEPT);
  });

  it("says a reload would lose the test when this tab cannot keep the token, and keeps the token out of the address", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => { throw new Error("refused"); }, removeItem: () => {} });
    await startTest();
    expect(prompt()).toBe("Question 1");
    expect(host.querySelector('.pv2-under [role="status"]')?.textContent).toBe(TAB_NOT_KEPT);
    expect(window.location.href).not.toContain(TOKEN);
  });

  it("moves the grade with the arrow keys from one tab stop, like a radio group", async () => {
    await render({ mode: "new", phone: false });
    const radios = () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const stops = () => radios().filter((r) => r.tabIndex === 0).map((r) => r.textContent);
    const checked = () => radios().find((r) => r.getAttribute("aria-checked") === "true")?.textContent;
    const [first, last] = [radios()[0].textContent, radios().at(-1)!.textContent];
    expect(stops()).toEqual([first]);
    await click("5");
    expect(stops()).toEqual(["5"]);
    expect((await keydown("ArrowRight", button("5"))).defaultPrevented).toBe(true);
    expect([checked(), stops(), document.activeElement?.textContent]).toEqual(["6", ["6"], "6"]);
    await keydown("ArrowUp", button("6"));
    expect(checked()).toBe("5");
    await keydown("End", button("5"));
    expect([checked(), document.activeElement?.textContent]).toEqual([last, last]);
    await keydown("ArrowRight", button(last!));
    expect(checked()).toBe(first);
    expect((await keydown("a", button(first!))).defaultPrevented).toBe(false);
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

  // D13: each box takes only what its form can mark, from the pad and from the keyboard alike.
  it.each<[Form, string[], string[], boolean]>([
    ["number", ["."], ["."], false],
    ["number", ["-", "."], ["−."], false],
    ["number", ["1", "."], ["1."], true],
    ["number", ["1", "-", "2"], ["12"], true],
    ["fraction", ["1", ".", "2", "ArrowDown", "3"], ["12", "3"], true],
    ["fraction", ["3", "ArrowDown", "0"], ["3", "0"], false],
    ["fraction", ["3", "ArrowDown", "-", "4"], ["3", "−4"], true],
    ["quotient_remainder", ["7", "ArrowRight", "-", "1"], ["7", "1"], true],
    ["quotient_remainder", ["7", "ArrowRight", "."], ["7", ""], false],
  ])("on a %s question the keyboard keys %j show %j, Submit on: %s", async (form, typed, shown, ready) => {
    forms = [form];
    await startTest();
    for (const key of typed) await keydown(key);
    expect(boxValues()).toEqual(shown);
    expect(submit().disabled).toBe(!ready);
  });

  it("turns off the decimal point in whole-number boxes and the minus in the remainder (D13)", async () => {
    forms = ["quotient_remainder"];
    await startTest();
    expect([button("Decimal point").disabled, button("Minus sign").disabled]).toEqual([true, false]);
    await keydown("ArrowRight");
    expect([button("Decimal point").disabled, button("Minus sign").disabled]).toEqual([true, true]);
    await press("Minus sign", "Decimal point", "4");
    expect(boxValues()).toEqual(["", "4"]);
  });

  it("says why a bottom number of 0 cannot be submitted", async () => {
    forms = ["fraction"];
    await startTest();
    await press("3");
    await keydown("ArrowDown");
    await press("0");
    expect(submit().disabled).toBe(true);
    expect(text()).toContain("The bottom number cannot be 0.");
    expect(answerCalls()).toHaveLength(0);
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

  it.each(["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "5", "Backspace"])("leaves %s to the email box while it has focus (D6)", async (key) => {
    forms = ["fraction"];
    await startTest();
    await click("Email me a link to finish later");
    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    expect(document.activeElement).toBe(email);
    expect((await keydown(key, email)).defaultPrevented).toBe(false);
    expect(activeBox()).toBe("top number, empty");
  });

  it("leaves the arrow keys alone on a one-box question", async () => {
    await startTest();
    expect((await keydown("ArrowDown")).defaultPrevented).toBe(false);
  });

  it("moves focus to the next question after a keyboard Submit, and to the End heading at the end (D12)", async () => {
    await startTest();
    expect(document.activeElement).toBe(host.querySelector(".pv2-question"));
    await keydown("4");
    await keydown("Enter");
    expect(prompt()).toBe("Question 2");
    expect(document.activeElement).toBe(host.querySelector(".pv2-question"));
    expect(document.activeElement?.getAttribute("aria-describedby")).toBe(host.querySelector(".pv2-count")?.id);
    expect(host.querySelector(".pv2-count")?.getAttribute("aria-live")).toBe("polite");
    answers.push(() => json(finished));
    await keydown("5");
    await keydown("Enter");
    expect(document.activeElement).toBe(host.querySelector(".pv2-end-title"));
  });

  // D7: the limit is per attempt. The server counts the two-box questions answered, so a resume keeps it.
  it.each([
    [2, true],
    [3, true],
    [4, false],
    [5, false],
  ])("resumed at the attempt's two-box question number %i shows the box hint: %s, and always keeps it for screen readers (D7)", async (ordinal, visible) => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(2 * ordinal, "fraction", ordinal - 1) });
    const hint = host.querySelector('[data-part="box-hint"]')!;
    expect(hint.getAttribute("aria-live")).toBe("polite");
    expect(hint.className).toBe(visible ? "pv2-hint" : "pv2-sr");
    expect(hint.textContent).toBe("Now typing the top number. Press any arrow key to switch boxes.");
  });

  it("counts the time away from a question that shows while the tab is hidden", async () => {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await startTest();
    await act(async () => vi.advanceTimersByTime(4_000));
    state.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => vi.advanceTimersByTime(1_000));
    await press("7");
    await act(async () => submit().click());
    expect(answerCalls()[0].body).toMatchObject({ timeMs: 5_000, awayCount: 1, awayMs: 4_000 });
  });

  it("keeps counting two-box questions across one-box questions in a test (D7)", async () => {
    forms = ["fraction", "number", "quotient_remainder", "number", "number", "fraction", "number", "fraction"];
    await startTest();
    const seen: boolean[] = [];
    for (let n = 1; n <= forms.length; n++) {
      const hint = host.querySelector('[data-part="box-hint"]');
      if (hint) seen.push(hint.className === "pv2-hint");
      await keydown("1");
      if (isTwoBox(forms[n - 1])) {
        await keydown("ArrowRight");
        await keydown("2");
      }
      await act(async () => submit().click());
    }
    expect(seen).toEqual([true, true, true, false]);
  });

  it("shows 12 dots and the question number, never how many are left or a keyboard, pill or review (D2, D4, D8)", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(12) });
    expect(host.querySelector(".pv2-count")?.textContent).toBe("Question 12");
    expect(host.querySelectorAll(".pv2-dots i")).toHaveLength(12);
    expect(host.querySelectorAll(".pv2-dots i.is-done")).toHaveLength(11);
    expect(host.querySelector(".pv2-dots")?.getAttribute("aria-hidden")).toBe("true");
    expect(text()).not.toMatch(/\bleft\b|keyboard|about \d+/i);
    expect(host.querySelector('[class*="pill"], canvas, audio')).toBeNull();
    expect(buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim()).filter((l) => !/^\d$|^answer/.test(l ?? ""))).toEqual(["Decimal point", "Minus sign", "Delete", "Submit →", "Email me a link to finish later"]);
  });

  it("shows only the box name on a phone", async () => {
    forms = ["fraction"];
    await startTest({ phone: true });
    expect(host.querySelector('[data-part="box-hint"]')!.textContent).toBe("Now typing the top number.");
  });
});

describe("saving an answer (S1)", () => {
  /** Edits from the pad and the keyboard while the answer is fixed: none of them may change the boxes. */
  async function tryEdits() {
    await press("7", "Delete", "Delete", "1");
    await keydown("8");
    await keydown("Backspace");
    await keydown("2");
  }

  it("fixes the answer and its time while a save hangs, gives up at the time limit, settles with one read, and retries the same", async () => {
    await startTest();
    answers.push(hang, () => json(nth(2)));
    reads.push(nth(1));
    await press("9");
    await act(async () => vi.advanceTimersByTime(3_000));
    await act(async () => submit().click());
    const first = answerCalls()[0].body as { boxes: string[]; timeMs: number };
    expect(first).toMatchObject({ boxes: ["9"], timeMs: 3_000 });
    expect(submit().disabled).toBe(true);
    await tryEdits();
    expect(boxValues()).toEqual(["9"]);
    await act(async () => vi.advanceTimersByTime(44_000));
    expect(alertShown()).toBeNull();
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(alertShown()).toBe(SAVE_FAILED);
    expect(calls.map((c) => `${c.method} ${c.url.replace(/.*attempts/, "")}`)).toEqual(["POST ", `POST /${ID}/answers`, `GET /${ID}`]);
    expect(submit().disabled).toBe(false);
    await tryEdits();
    expect(boxValues()).toEqual(["9"]);
    const sent = calls.length;
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(calls).toHaveLength(sent);
    await act(async () => submit().click());
    expect(answerCalls()[1].body).toEqual(first);
    expect(prompt()).toBe("Question 2");
    expect(alertShown()).toBeNull();
  });

  it("keeps the same answer through a failed save, reading once to see it was not stored", async () => {
    await startTest();
    answers.push(() => json({ error: "store_failed", message: "The test cannot be saved right now." }, 503));
    reads.push(nth(1));
    await press("4", "2");
    await act(async () => submit().click());
    expect(alertShown()).toBe(SAVE_FAILED);
    expect(prompt()).toBe("Question 1");
    await tryEdits();
    expect(boxValues()).toEqual(["42"]);
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(answerCalls()).toHaveLength(1);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1);
  });

  it("ignores edits while a save that succeeds is pending, and stores the answer as first submitted", async () => {
    await startTest();
    let release!: () => void;
    answers.push(() => new Promise<Response>((resolve) => { release = () => resolve(json(nth(2))); }));
    await press("6");
    await act(async () => submit().click());
    await tryEdits();
    expect(boxValues()).toEqual(["6"]);
    await act(async () => release());
    expect(answerCalls().map((c) => (c.body as { boxes: string[] }).boxes)).toEqual([["6"]]);
    expect(prompt()).toBe("Question 2");
    expect(boxValues()).toEqual([""]);
  });

  it.each([
    ["already_answered", 409],
    ["wrong_question", 409],
    ["not_in_progress", 409],
    ["network", 0],
  ])("settles a %s reply with one read and carries on from there", async (error, status) => {
    await startTest();
    answers.push(() => (status === 0 ? Promise.reject(new TypeError("offline")) : json({ error, message: "x" }, status)));
    reads.push(nth(2));
    await press("5");
    await act(async () => submit().click());
    expect(calls.map((c) => c.method).slice(-2)).toEqual(["POST", "GET"]);
    expect(prompt()).toBe("Question 2");
    expect(alertShown()).toBeNull();
  });

  it("shows the End screen when another tab's final answer won (not_in_progress, then one read)", async () => {
    await startTest();
    answers.push(() => json({ error: "not_in_progress", message: "This test is no longer open." }, 409));
    reads.push(finished);
    await press("5");
    await act(async () => submit().click());
    expect(answerCalls()).toHaveLength(1);
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job, Asha. You did it!");
  });

  it("shows the server's sentence for an answer it cannot mark, and lets the child change it from what was sent", async () => {
    await startTest();
    let refuse!: () => void;
    answers.push(() => new Promise<Response>((resolve) => { refuse = () => resolve(json({ error: "bad_request", message: "Write a number." }, 400)); }));
    await press("3");
    await act(async () => submit().click());
    await tryEdits();
    await act(async () => refuse());
    expect(alertShown()).toBe("Write a number.");
    expect(boxValues()).toEqual(["3"]);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(0);
    await press("4");
    expect(boxValues()).toEqual(["34"]);
  });

  it("shows the expired notice when the 24 hours have passed", async () => {
    await startTest();
    answers.push(() => json({ error: "expired", message: "This test has expired. Start a new one." }, 410));
    await press("5");
    await act(async () => submit().click());
    expect(text()).toContain("This test has expired.");
    expect(document.activeElement?.textContent).toBe("This test has expired.");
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
    await resume({ kind: "end", attemptId: ID, token: TOKEN });
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job. You did it!");
  });
});

describe("resuming", () => {
  it("goes straight to the next question when this device keeps the name", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(6) });
    expect(prompt()).toBe("Question 6");
  });

  it("asks the first name again on another device, keeps it there, then shows the question", async () => {
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(6) });
    expect(prompt()).toBeUndefined();
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Kai");
    await click("Continue for Kai →");
    expect(localStorage.getItem(localChildNameKey(ID))).toBe("Kai");
    expect(prompt()).toBe("Question 6");
  });

  // S2: the emailed link carries the token; the page moves it into this tab and out of the address on arrival.
  it("takes the token out of a resume link's address and keeps it in this tab, and a reload opens the attempt with it", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    window.history.replaceState(null, "", `/start/resume?attempt=${ID}&token=${TOKEN}`);
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(3) });
    expect(window.location.pathname + window.location.search).toBe(`/start/resume?attempt=${ID}`);
    expect(sessionStorage.getItem(tabTokenKey(ID))).toBe(TOKEN);
    await act(async () => root.unmount());
    root = createRoot(host);
    reads.push(asking(3));
    await resume({ kind: "tab", attemptId: ID });
    expect(calls).toEqual([expect.objectContaining({ url: `/api/assessment-v2/attempts/${ID}`, method: "GET", auth: `Bearer ${TOKEN}` })]);
    expect(prompt()).toBe("Question 3");
  });

  it("shows the missing-link notice for an address with no token when this tab keeps none, asking nothing", async () => {
    await resume({ kind: "tab", attemptId: ID });
    expect(text()).toContain("This link does not open a test.");
    expect(calls).toHaveLength(0);
  });

  it.each([
    [{ error: "expired", message: "x" }, 410, "This test has expired."],
    [{ error: "not_found", message: "x" }, 404, "This link does not open a test."],
  ])("shows a notice when this tab's token reads %j", async (body, status, notice) => {
    sessionStorage.setItem(tabTokenKey(ID), TOKEN);
    reads.push(() => json(body, status));
    await resume({ kind: "tab", attemptId: ID });
    expect(text()).toContain(notice);
  });

  it("offers one more try when the read fails, and reads again only on the press", async () => {
    sessionStorage.setItem(tabTokenKey(ID), TOKEN);
    localStorage.setItem(localChildNameKey(ID), "Asha");
    reads.push(() => Promise.reject(new TypeError("offline")), asking(4));
    await resume({ kind: "tab", attemptId: ID });
    expect(alertShown()).toBe(OPEN_FAILED);
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(calls).toHaveLength(1);
    await click(/Try again/);
    expect(calls).toHaveLength(2);
    expect(prompt()).toBe("Question 4");
  });

  // D11: a parent-started attempt has no token in the browser; the signed-in owner's session opens and answers it.
  it("answers a signed-in parent's own attempt with no token, and offers no emailed link", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    window.history.replaceState(null, "", `/start/resume?attempt=${ID}`);
    await resume({ kind: "test", attemptId: ID, token: null, view: asking(1) });
    expect(prompt()).toBe("Question 1");
    expect(text()).not.toContain("Email me a link to finish later");
    await press("5");
    await act(async () => submit().click());
    expect(answerCalls()[0]).toMatchObject({ url: `/api/assessment-v2/attempts/${ID}/answers`, auth: null });
    expect(prompt()).toBe("Question 2");
    expect(sessionStorage.length).toBe(0);
    expect(window.location.search).toBe(`?attempt=${ID}`);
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

  it("closes on Escape and gives focus back to the link", async () => {
    await startTest();
    await click("Email me a link to finish later");
    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    expect(document.activeElement).toBe(email);
    await keydown("Escape", email);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button("Email me a link to finish later"));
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

describe("the parent after the test (UNI-345)", () => {
  const emailInput = () => host.querySelector<HTMLInputElement>('input[type="email"]')!;
  const sendButton = () => button("Send the report →");
  const eyebrow = () => host.querySelector(".pv2-eyebrow")?.textContent;
  const heading = () => host.querySelector(".pv2-ask-h")?.textContent;
  const claimCalls = () => calls.filter((c) => c.url.endsWith("/report") && c.method === "POST");
  const banner = () => host.querySelector('[data-part="report-ready"]')?.textContent ?? null;
  const select = () => host.querySelector<HTMLSelectElement>("select")!;
  const choose = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(), value);
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });

  /** A new test to its End screen, then the parent's email card. */
  async function finishTest() {
    await startTest();
    answers.push(() => json(finished));
    await press("5");
    await act(async () => submit().click());
  }
  /** Through the card and the region step to the first goal question. */
  async function toGoals() {
    await type(emailInput(), "parent@example.com");
    await click("Send the report →");
    await choose("BC");
    await click("Next →");
  }
  const answerGoals = async (...labels: string[]) => { for (const label of labels) await click(label); };

  it("shows the parent card under the celebration: one email field and Send, no code and no extra lines (P1, P3)", async () => {
    await finishTest();
    const parts = [...host.querySelectorAll("[data-part]")].map((el) => el.getAttribute("data-part"));
    expect(parts).toEqual(["end-celebration", "parent-email"]);
    const card = host.querySelector('[data-part="parent-email"]')!;
    expect(card.querySelector(".pv2-eyebrow")?.textContent).toBe("For parents");
    expect(card.querySelector("h2")?.textContent).toBe("Where should we send Asha's placement report?");
    expect([...card.querySelectorAll("input")].map((i) => i.type)).toEqual(["email"]);
    expect(card.querySelector("label")?.textContent).toBe("Parent email");
    expect(sendButton().textContent).toBe("Send the report →");
    expect(text()).not.toContain("We email it to you right away.");
    expect(text()).not.toContain("We use this email only");
    expect(text()).not.toMatch(/code/i);
  });

  it.each([
    ["", false], ["parent", false], ["parent@", false], ["parent@example", false], ["pa rent@example.com", false],
    ["parent@example.com", true], ["  parent@example.com  ", true],
  ])("allows Send for %j only with a valid email (P2)", async (value, valid) => {
    await finishTest();
    await type(emailInput(), value);
    expect(sendButton().disabled).toBe(!valid);
    await act(async () => emailInput().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(eyebrow()).toBe(valid ? "For parents · Question 1 of 4" : "For parents");
    expect(claimCalls()).toHaveLength(0);
  });

  it("asks the region with Canada or the United States, and allows Next only with a province or state (P4)", async () => {
    await finishTest();
    await type(emailInput(), "parent@example.com");
    await click("Send the report →");
    expect(eyebrow()).toBe("For parents · Question 1 of 4");
    expect(heading()).toBe("Where do you live?");
    expect(document.activeElement).toBe(host.querySelector(".pv2-ask-h"));
    expect(button("Canada").getAttribute("aria-pressed")).toBe("true");
    const options = () => [...select().options].map((o) => o.value);
    expect(options()).toHaveLength(1 + 13);
    expect(button("Next →").disabled).toBe(true);
    await choose("BC");
    expect(button("Next →").disabled).toBe(false);
    await click("United States");
    expect(select().value).toBe("");
    expect(options()).toHaveLength(1 + 51);
    expect(select().options[0].textContent).toBe("Choose a state");
    expect(button("Next →").disabled).toBe(true);
    await choose("WA");
    await click("Next →");
    expect(eyebrow()).toBe("For parents · Question 2 of 4");
  });

  it("asks each goal question on its own screen with full-width answer cards, counting the region step (P5)", async () => {
    await finishTest();
    await toGoals();
    const seen: [string | undefined, string | undefined, string[]][] = [];
    for (const pick of ["Get ready for the next grade", "Enjoys it", "Only school"]) {
      seen.push([eyebrow(), heading(), [...host.querySelectorAll(".pv2-cards button")].map((b) => b.textContent ?? "")]);
      await click(pick);
    }
    expect(seen.map(([e, h]) => [e, h])).toEqual([
      ["For parents · Question 2 of 4", "What is your main goal for Asha in math?"],
      ["For parents · Question 3 of 4", "How does Asha feel about math right now?"],
      ["For parents · Question 4 of 4", "What math help does Asha get now, other than school?"],
    ]);
    expect(seen.map(([, , cards]) => cards)).toEqual(GOAL_QUESTIONS.map((q) => q.options.map((o) => o.label)));
  });

  it("sends the report once with the email, name, region and answers after the last goal, then shows it here under the banner (P2, P6, RC-21)", async () => {
    await finishTest();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
    await toGoals();
    expect(claimCalls()).toHaveLength(0);
    await answerGoals("Catch up to grade level", "Finds it hard", "A tutor or learning centre");
    expect(claimCalls()).toEqual([expect.objectContaining({
      url: `/api/assessment-v2/attempts/${ID}/report`, method: "POST", auth: `Bearer ${TOKEN}`,
      body: { firstName: "Asha", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up", feeling: "finds_hard", help: "tutor" }, email: "parent@example.com" },
    })]);
    // The report is read by the token in the header, never in the address.
    expect(calls.filter((c) => c.method === "GET" && c.url.endsWith("/report"))).toEqual([expect.objectContaining({ url: `/api/assessment-v2/attempts/${ID}/report`, auth: `Bearer ${TOKEN}` })]);
    expect(banner()).toBe("Placement report readyAsha's report is below. We sent a copy by email.");
    expect(host.querySelector("#rpt-level")?.textContent).toBe(REPORT_VIEW.headline);
    expect(window.location.search).not.toContain(TOKEN);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it.each([
    ["failed", "We could not send the email."],
    ["rate_limited", "We could not send the email right now. Try again in a few minutes."],
    ["refused", "We could not send the email right now."],
  ])("RC-21, finding 8: shows the report when the send answered %s, says the email could not go, and offers to send it again", async (email, line) => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ path: "link", attemptId: ID, email, view: REPORT_VIEW }), () => json({ path: "link", attemptId: ID, email: "sent", view: REPORT_VIEW }));
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(banner()).toBe(`Placement report readyAsha's report is below. ${line}`);
    expect(banner()).not.toContain("inbox");
    expect(host.querySelector("#rpt-level")?.textContent).toBe(REPORT_VIEW.headline);
    // The report came with the send's answer: no second read.
    expect(calls.filter((c) => c.method === "GET" && c.url.endsWith("/report"))).toEqual([]);
    await click("Send the email again →");
    expect(claimCalls()).toHaveLength(2);
    expect(claimCalls()[1].body).toEqual(claimCalls()[0].body);
    expect(banner()).toContain("We sent a copy by email.");
    expect(buttons().some((b) => b.textContent === "Send the email again →")).toBe(false);
  });

  it("updates a pending email to failed and offers a resend without a timed wait message", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ path: "link", attemptId: ID, email: "sending", deliveryId: "receipt", view: REPORT_VIEW }),
      () => json({ path: "link", attemptId: ID, email: "sent", view: REPORT_VIEW }));
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(banner()).toContain("We are sending a copy by email.");
    expect(buttons().some((b) => b.textContent === "Send the email again →")).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(banner()).toContain("We could not send the email.");
    expect(banner()).not.toContain("Try again in a few minutes.");
    expect(calls.find((c) => c.url.endsWith("?delivery=receipt"))).toMatchObject({ method: "GET", auth: `Bearer ${TOKEN}` });
    await click("Send the email again →");
    expect(claimCalls()).toHaveLength(2);
    expect(banner()).toContain("We sent a copy by email.");
  });

  it("shows the attempt email limit without a time estimate or a resend button", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ path: "link", attemptId: ID, email: "send_limit", view: REPORT_VIEW }));
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(banner()).toContain("We reached the email limit for this report.");
    expect(banner()).not.toContain("Try again in a few minutes.");
    expect(buttons().some((b) => b.textContent === "Send the email again →")).toBe(false);
  });

  const postOutcomes = ["rate_limited", "refused", "failed", "sent"] as const;
  const readOutcomes = ["found", "needs_send", "unavailable", "saved"] as const;
  it.each(postOutcomes.flatMap((email) => readOutcomes.map((read) => ({ email, read }))))(
    "offers working actions after a $email send and a $read report read", async ({ email, read }) => {
      await finishTest();
      await toGoals();
      const reportRead = {
        found: () => json({ status: "found", view: REPORT_VIEW }),
        needs_send: () => json({ status: "needs_send", message: "Send the email again to open the report." }),
        unavailable: () => json({ error: "store_failed", message: "The report cannot be shown right now." }, 503),
        saved: () => json({ status: "saved", message: "This report is saved to an account. Sign in to see it." }),
      };
      claims.push(() => json({ path: "link", attemptId: ID, email, view: null }), () => json({ path: "link", attemptId: ID, email: "sent", view: REPORT_VIEW }));
      reportReads.push(reportRead[read]());
      await answerGoals("Catch up to grade level", "Finds it hard", "Only school");

      const hasButton = (label: string) => buttons().some((b) => b.textContent === label);
      expect(hasButton("Show the report →")).toBe(read === "unavailable");
      const canResend = read !== "saved" && (read !== "found" || email !== "sent");
      expect(hasButton("Send the email again →")).toBe(canResend);
      if (read === "found") expect(banner()).toContain("Placement report ready");
      if (read === "saved") expect(host.querySelector('a[href^="/sign-in?next="]')).not.toBeNull();
      if (canResend) {
        await click("Send the email again →");
        expect(claimCalls()).toHaveLength(2);
        expect(banner()).toContain("We sent a copy by email.");
      }
    },
  );

  // Review finding 3: the server refused because another tab signed in or out; only a reload shows the right destination.
  it("asks for a reload when the send answers session_changed, and sends nothing more", async () => {
    await finishTest();
    await toGoals();
    const message = "You signed in or out in another tab, so we did not send the report. Reload this page to see where it goes.";
    claims.push(() => json({ error: "session_changed", message }, 409));
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(alertShown()).toBe(message);
    expect(buttons().some((b) => b.textContent === "Try again →")).toBe(false);
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload } as Location);
    await click("Reload the page →");
    expect(reload).toHaveBeenCalledOnce();
    expect(claimCalls()).toHaveLength(1);
  });

  it("RC-19: a signed-in parent sees the account's address read-only, sends the account it showed, and opens the account report", async () => {
    const account = { parentId: "22222222-2222-4333-8444-555555555555", email: "owner@family.ca" };
    for (const email of ["sent", "failed"] as const) {
      nav.push.mockReset();
      calls.length = 0;
      await render({ mode: "new", phone: false, account });
      await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
      await click("5");
      await click(/^Continue/);
      await click(/I understand/);
      answers.push(() => json(finished));
      await press("5");
      await act(async () => submit().click());
      expect(emailInput().readOnly).toBe(true);
      expect(emailInput().value).toBe("owner@family.ca");
      expect(sendButton().disabled).toBe(false);
      await click("Send the report →");
      await choose("BC");
      await click("Next →");
      claims.push(() => json({ path: "account", attemptId: ID, reportPath: `/account/report/${ID}`, email }));
      await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
      expect(claimCalls().map((c) => c.body)).toEqual([{ firstName: "Asha", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up", feeling: "finds_hard", help: "school_only" }, account }]);
      if (email === "failed") {
        expect(nav.push).not.toHaveBeenCalled();
        expect(host.textContent).toContain("We could not send the email.");
        expect(host.querySelector(`a[href="/account/report/${ID}"]`)).not.toBeNull();
        claims.push(() => json({ path: "account", attemptId: ID, reportPath: `/account/report/${ID}`, email: "sent" }));
        await click("Send the email again →");
        expect(claimCalls()).toHaveLength(2);
      }
      // The address says nothing about the email.
      expect(nav.push.mock.calls).toEqual([[`/account/report/${ID}?ready=1`]]);
      await act(async () => root.unmount());
      root = createRoot(host);
    }
  });

  it("goes back a step without losing an answer", async () => {
    await finishTest();
    await toGoals();
    await click("Catch up to grade level");
    await click("← Back");
    expect(eyebrow()).toBe("For parents · Question 2 of 4");
    expect(button("Catch up to grade level").getAttribute("aria-pressed")).toBe("true");
    await click("← Back");
    expect(select().value).toBe("BC");
  });

  it("shows the server's refusal, sends nothing more by itself, and sends again only on the press", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "signed_out", message: "Sign in to save this test." }, 401), () => Promise.reject(new TypeError("offline")));
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(alertShown()).toBe("Sign in to save this test.");
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(claimCalls()).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
    await click("Try again →");
    expect(claimCalls()).toHaveLength(2);
    expect(alertShown()).toBe(CLAIM_FAILED);
    await click("Try again →");
    expect(claimCalls()).toHaveLength(3);
    expect(banner()).toContain("Placement report ready");
  });

  it("asks the child's first name on the card when this device has none, and claims with it", async () => {
    window.history.replaceState(null, "", `/start/resume?attempt=${ID}&token=${TOKEN}`);
    await resume({ kind: "end", attemptId: ID, token: TOKEN });
    expect(sessionStorage.getItem(tabTokenKey(ID))).toBe(TOKEN);
    expect(window.location.search).toBe(`?attempt=${ID}`);
    expect(host.querySelector('[data-part="parent-email"] h2')?.textContent).toBe("Where should we send the placement report?");
    await type(emailInput(), "parent@example.com");
    expect(sendButton().disabled).toBe(true);
    await type(host.querySelector<HTMLInputElement>('[data-part="parent-email"] input[type="text"]')!, " Kai ");
    await toGoals();
    expect(heading()).toBe("What is your main goal for Kai in math?");
    await answerGoals("Catch up to grade level", "Finds it hard", "Only school");
    expect(claimCalls().map((c) => (c.body as { firstName: string }).firstName)).toEqual(["Kai"]);
  });

  // D11: a signed-in parent's own attempt already belongs to the child, so there is no card and no claim.
  it("offers a signed-in parent's own finished attempt only its report, with no email card and no claim", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "end", attemptId: ID, token: null });
    expect(host.querySelector('[data-part="parent-email"]')).toBeNull();
    expect(host.querySelector('input[type="email"]')).toBeNull();
    const card = host.querySelector('[data-part="parent-report"]')!;
    expect(card.querySelector("h2")?.textContent).toBe("Asha's placement report is ready.");
    expect(card.querySelector("a")?.getAttribute("href")).toBe(`/account/report/${ID}`);
    expect(calls).toHaveLength(0);
  });
});
