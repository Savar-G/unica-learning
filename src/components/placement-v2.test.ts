// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localChildNameKey, tabTokenKey } from "@/lib/assessment-v2-attempt/resume-client";
import { GOAL_QUESTIONS } from "@/lib/child-goals";
import type { RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import type { ResumeOpening } from "@/lib/assessment-v2-attempt/test-client";
import { BOX_NAMES, goalOptionLabel, isTwoBox } from "@/lib/assessment-v2-attempt/test-screen";
import type { AttemptV2View, PublicQuestionV2 } from "@/lib/assessment-v2-attempt/types";
import { placementFunnel, PLACEMENT_FUNNEL_EVENTS } from "@/lib/assessment-v2-attempt/funnel";
import { OPEN_FAILED, PlacementTestV2, SAVE_FAILED, TAB_NOT_KEPT, type PlacementTestProps } from "@/components/placement-v2";
import { childChoiceLabels, preselectedChild, CLAIM_FAILED } from "@/components/placement-v2-parent";
import { PlacementFlaggedOnce } from "@/components/placement-funnel-flagged";
import { FACTS_READ_BACKOFF_MS, FACTS_RECOVERY_LIMIT_MS } from "./placement-v2-facts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ getSession: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn() }));
const familyRow = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase-browser", () => ({
  browserClient: () => ({
    auth,
    from: () => ({ select: () => ({ eq: (_column: string, id: string) => ({
      abortSignal: () => ({ maybeSingle: () => familyRow(id) }),
    }) }) }),
  }),
}));

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

/** Every track() call; the consent gate behind it has its own tests (analytics.test.ts). */
const tracked = vi.hoisted(() => vi.fn<(event: string, props?: Record<string, unknown>) => void>());
vi.mock("@/lib/track", () => ({ track: tracked }));

const ID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "t".repeat(43);
const PHONE = "(604) 555-0123";
type Form = PublicQuestionV2["form"];
type InProgress = Extract<AttemptV2View, { status: "in_progress" }>;

const question = (n: number, form: Form = "number"): PublicQuestionV2 => ({
  levelId: "L5", topicId: "5-1", question: { id: `q-${n}`, prompt: `Question ${n}` }, form,
  boxesCount: BOX_NAMES[form].length, lowestTerms: false,
});
/** Question n; the two-box count is the server's, from the forms of the questions before it. */
const asking = (n: number, form: Form = "number", twoBoxAnswered = 0): InProgress => ({
  status: "in_progress", attemptId: ID, grade: 5, answeredCount: n - 1, twoBoxAnswered, resumeUntil: "2026-12-05T17:00:00.000Z", question: question(n, form),
});
const done = (status: "placed" | "early-sign" | "clear", answeredCount = 20): AttemptV2View => ({
  status: "completed", attemptId: ID, grade: 5, answeredCount, completedAt: "2026-12-04T18:00:00.000Z",
  result: {
    status, start: status === "clear" ? null : { levelId: "L5", topicId: "5-1" }, rulesVersion: "test",
    cutStep: null, rootCauseStatus: "not-needed", gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [],
  },
});
const finished = done("placed");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** A finished test as the server's End opening carries it (UNI-332): the status and the question count only. */
const FINISHED = { status: "placed", answeredCount: 20 } as const;

interface Call { url: string; method: string; body: unknown; auth: string | null; signal?: AbortSignal | null }
let calls: Call[];
/** The server's next answers to an answer, in order; with none left, the next question of `forms`. */
let answers: ((call: Call) => Promise<Response> | Response)[];
let reads: (AttemptV2View | ((call: Call) => Promise<Response> | Response))[];
let factsReplies: ((call: Call) => Promise<Response> | Response)[];
let forms: Form[];
/** Overrides for claim requests. */
let claims: ((call: Call) => Promise<Response> | Response)[];
const FACTS_URL = `/api/assessment-v2/attempts/${ID}/facts`;
const FACTS_LIMIT = 120_000;
const stoppedFacts = { status: "ended", seconds: 120, elapsedMs: FACTS_LIMIT, answered: 0, endedBy: "time", position: 0 };
const facts = [
  { id: "f0-2p6", a: 2, op: "+", b: 6 },
  { id: "f1-3x7", a: 3, op: "×", b: 7 },
  { id: "f2-3p8", a: 3, op: "+", b: 8 },
] satisfies RunningFactsV2View["facts"];

const runningFacts = (position = 0, elapsedMs = 0, answered = position): RunningFactsV2View => ({
  status: "running", seconds: 120, elapsedMs, remainingMs: FACTS_LIMIT - elapsedMs, answered, position,
  answerToken: `answer-token-${position}`, facts: facts.slice(position),
});

/** Question n of a test whose question forms are `forms`. */
const nth = (n: number) => asking(n, forms[n - 1] ?? "number", forms.slice(0, n - 1).filter(isTwoBox).length);

function server() {
  calls = [];
  claims = [];
  familyRow.mockReset().mockResolvedValue({ data: { id: ID, name: "Morgan" }, error: null });
  auth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  auth.getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: ID } } }, error: null });
  auth.verifyOtp.mockReset().mockResolvedValue({ error: null, data: { user: { id: ID, email: "parent@example.com" } } });
  answers = [];
  reads = [];
  factsReplies = [];
  forms = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, auth: (init.headers as Record<string, string>)?.Authorization ?? null, signal: init.signal };
    calls.push(call);
    if (url === "/api/assessment-v2/attempts") return json({ ...nth(1), token: TOKEN }, 201);
    if (url.startsWith(FACTS_URL)) return factsReplies.shift()?.(call) ?? json(stoppedFacts);
    if (url.endsWith("/answers")) {
      const next = answers.shift();
      if (next) return next(call);
      return json(nth(calls.filter((c) => c.url.endsWith("/answers")).length + 1));
    }
    if (url.endsWith("/resume-link")) return json({ ok: true, resumeUntil: "2026-12-05T17:00:00.000Z" });
    if (url.endsWith("/claim")) return claims.shift()?.(call) ?? json({ attemptId: ID, childId: "child", alreadyClaimed: false, reportOnly: false, reportPath: `/account/report/${ID}` });
    const read = reads.shift();
    return typeof read === "function" ? read(call) : json(read ?? nth(1));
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
const phoneInput = () => host.querySelector<HTMLInputElement>('input[type="tel"]')!;
const typePhone = (value = PHONE) => type(phoneInput(), value);
const press = (...keys: string[]) => keys.reduce<Promise<void>>((done, key) => done.then(() => act(async () => [...host.querySelectorAll<HTMLButtonElement>(".pv2-pad button")].find((b) => b.textContent === key || b.getAttribute("aria-label") === key)!.click())), Promise.resolve());
const keydown = async (key: string, target: HTMLElement = document.body) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => target.dispatchEvent(event));
  return event;
};
const submit = () => button(/Submit/);
const prompt = () => host.querySelector(".pv2-question")?.textContent;
const boxValues = () => [...host.querySelectorAll(".pv2-box")].map((b) => b.textContent);
const answerCalls = () => calls.filter((c) => c.url === `/api/assessment-v2/attempts/${ID}/answers`);
const factsCalls = () => calls.filter((c) => c.url.startsWith(FACTS_URL));
const resume = (opening: ResumeOpening, phone = false) => render({ mode: "resume", phone, opening });
const activeBox = () => host.querySelector(".pv2-box.is-on")?.getAttribute("aria-label");
const alertShown = () => host.querySelector('[role="alert"]')?.textContent ?? null;
const liveButtons = () => buttons().filter((b) => !b.disabled).map((b) => b.textContent);
const offline = () => Promise.reject(new TypeError("offline"));
const delayed = (ms: number, response: () => Response) => new Promise<Response>((resolve) => setTimeout(() => resolve(response()), ms));

/** A new test through Start and Rules to the warm-up. */
async function startWarmup({ phone = false, name = "Asha" } = {}) {
  await render({ mode: "new", phone });
  await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, name);
  await click("5");
  await click(/^Continue/);
  await click(/I understand/);
}

async function startTest(options?: Parameters<typeof startWarmup>[0]) {
  await startWarmup(options);
  await click("Continue →");
}

beforeEach(() => {
  nav.push.mockReset();
  nav.replace.mockReset();
  nav.refresh.mockReset();
  tracked.mockReset();
  placementFunnel.reset();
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
  it.each([false, true])("shows the pause on an already open rules screen (phone: %s)", async (phone) => {
    await render({ mode: "new", phone, liveLevels: { lower: 3, upper: 6 } });
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
    await click("5");
    await click(/^Continue/);
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "signup_paused" }, 409));

    await click(/I understand/);

    expect(alertShown()).toBe("New math tests are paused for now.");
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/assessment-v2/attempts", expect.objectContaining({
      method: "POST", body: JSON.stringify({ grade: 5 }),
    }));
    expect(window.location.search).toBe("");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("leaves Start retryable and saves no attempt after a malformed success", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ ...asking(1), token: TOKEN, question: {} }, 201));
    await startWarmup();
    expect(alertShown()).toBe("Something went wrong, and the test did not start. Press the button to try again.");
    expect(button(/I understand/).disabled).toBe(false);
    expect(sessionStorage.getItem(tabTokenKey(ID))).toBeNull();
    expect(location.search).not.toContain(ID);
  });

  it("shows the grade waitlist when the server closes the selected grade after rules opened", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "grade_not_open" }, 409));
    await startWarmup();
    expect(host.querySelector("h1")?.textContent).toBe("The assessment for Grade 5 isn't open yet. Join the waitlist and we'll let you know when it opens.");
    expect(host.querySelector('input[type="email"]')).not.toBeNull();
  });

  it.each([
    { status: 404, error: "not_found" },
    { status: 503, error: "store_failed" },
  ])("keeps the start retry for a $status $error reply", async ({ status, error }) => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ error }, status));
    await startWarmup();
    expect(alertShown()).toBe("Something went wrong, and the test did not start. Press the button to try again.");
    expect(button(/I understand/).disabled).toBe(false);
  });

  it.each([
    { upper: 6, grade: 7 }, { upper: 6, grade: 8 }, { upper: 6, grade: 9 },
    { upper: 6, grade: 10 }, { upper: 6, grade: 11 }, { upper: 6, grade: 12 },
    { upper: 8, grade: 9 }, { upper: 8, grade: 12 },
  ])("shows the Grade $grade waitlist with the 3–$upper range before asking for a name or creating an attempt", async ({ upper, grade }) => {
    await render({ mode: "new", phone: false, liveLevels: { lower: 3, upper } });
    await click(String(grade));
    await click(/^Continue/);
    expect(host.querySelector("h1")?.textContent).toBe(`The assessment for Grade ${grade} isn't open yet. Join the waitlist and we'll let you know when it opens.`);
    expect(host.querySelector('input[type="email"]')).not.toBeNull();
    expect(host.querySelector("#pv2-child-name")).toBeNull();
    expect(calls).toEqual([]);
  });

  it.each([
    { upper: 6, grade: 6 }, { upper: 8, grade: 6 }, { upper: 8, grade: 7 }, { upper: 8, grade: 8 },
  ])("opens Grade $grade through the existing rules screen with the 3–$upper range", async ({ upper, grade }) => {
    await render({ mode: "new", phone: false, liveLevels: { lower: 3, upper } });
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Sam");
    await click(String(grade));
    await click(/^Continue/);
    expect(button(/I understand/).textContent).toBe("I understand. Start the warm-up →");
    expect(host.querySelector('input[type="email"]')).toBeNull();
  });

  it("refreshes the grade picker if a grade opens while its waitlist form is displayed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: false }, 409)));
    await render({ mode: "new", phone: false, liveLevels: { lower: 3, upper: 6 }, waitlistGrade: 8 });
    await type(host.querySelector<HTMLInputElement>('input[type="email"]')!, "parent@example.invalid");
    await click("Join the waitlist");
    await click(/^Start the assessment/);
    expect(nav.replace).toHaveBeenCalledWith("/start/test");
    expect(nav.refresh).toHaveBeenCalledOnce();
    expect(host.querySelector("#pv2-child-name")).not.toBeNull();
  });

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
    expect(host.querySelector(".pv2-lead")?.textContent).not.toMatch(/Calm fact warm-up|\d+\s*minutes|\d+\s*min\b/);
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

describe("the facts warm-up", () => {
  const timer = () => host.querySelector('[role="timer"]');
  const pad = () => host.querySelector('[data-part="answer-pad"]');
  const enabledPadButtons = () => [...host.querySelectorAll<HTMLButtonElement>('[data-part="answer-pad"] button')].filter((button) => !button.disabled);
  const fact = () => host.querySelector('[data-part="fact-prompt"]');
  const tick = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

  it("has one warm-up pill with a ring and one inline fact on a phone", async () => {
    factsReplies.push(() => json(runningFacts()));
    await startWarmup({ phone: true });
    expect([...host.querySelectorAll('header [class*="pill"]')]).toEqual([timer()]);
    expect(timer()?.querySelector("svg circle")).toBeTruthy();
    expect(timer()?.textContent).toBe("Warm-up · 2:00");
    expect(host.querySelector(".pv2-eyebrow")?.textContent).toBe("Quick facts");
    expect(host.querySelector(".pv2-facts-prompt")?.textContent).toBe("Answer as many as you can. Steady is better than fast.");
    expect(host.querySelectorAll('[data-part="fact-prompt"]')).toHaveLength(1);
    expect(fact()?.firstElementChild?.textContent).toBe("2 + 6 =");
    await press("1", "2", "3", "4");
    expect(fact()?.lastElementChild?.textContent).toBe("123");
    expect(pad()?.querySelector('[aria-label="Decimal point"], [aria-label="Minus sign"]')).toBeNull();
    expect(text()).not.toMatch(/keyboard|press enter/i);
  });

  it.each([["early", 17_500, "1:43"], ["time", FACTS_LIMIT, "0:00"]])(
    "freezes at the server's %s stop, disables the fading pad, and shares the live question prompt class",
    async (endedBy, elapsedMs, clock) => {
      factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)), () => json({ ...stoppedFacts, endedBy, elapsedMs }));
      await startWarmup();
      expect(enabledPadButtons()).toContain(button("7"));
      if (endedBy === "early") await click("End warm-up");
      else await tick(1000);
      expect(factsCalls().at(-1)).toMatchObject({ method: endedBy === "early" ? "POST" : "GET", url: endedBy === "early" ? `${FACTS_URL}/end` : FACTS_URL });
      expect(timer()?.textContent).toBe(`Warm-up · ${clock}`);
      expect(host.querySelector(".pv2-check svg path")).toBeTruthy();
      expect(document.activeElement?.textContent).toBe("Warm-up done.");
      const donePrompt = [...host.querySelectorAll("p")].find((p) => p.textContent?.startsWith("Next come the placement questions."));
      expect(donePrompt?.textContent).toBe("Next come the placement questions. Take your time with each one.");
      expect(pad()?.classList.contains("is-leaving")).toBe(true);
      expect(pad()?.getAttribute("aria-hidden")).toBe("true");
      expect(enabledPadButtons()).toEqual([]);
      await keydown("7");
      await keydown("Enter");
      expect(factsCalls()).toHaveLength(2);
      await tick(179);
      expect(pad()).toBeTruthy();
      await tick(1);
      expect(pad()).toBeNull();
      await tick(5_000);
      expect(timer()?.textContent).toBe(`Warm-up · ${clock}`);
      await click("Continue →");
      expect(prompt()).toBe("Question 1");
      expect(donePrompt?.className).toBe(host.querySelector("p.pv2-question")?.className);
    },
  );

  it("keeps the pad locked on a slow save and uses each new reply's answer token", async () => {
    let release = () => {};
    factsReplies.push(
      () => json(runningFacts()),
      () => new Promise<Response>((resolve) => { release = () => resolve(json(runningFacts(1, 4500))); }),
      () => json(runningFacts(2, 4700)),
    );
    await startWarmup();
    await press("8");
    await tick(500);
    expect(enabledPadButtons()).toContain(submit());
    await click(/Submit/);
    expect(factsCalls()[1]).toMatchObject({ url: `${FACTS_URL}/answers`, method: "POST", auth: `Bearer ${TOKEN}`, body: {
      factId: facts[0].id, response: "8", browserMs: 500, answerToken: "answer-token-0",
    } });
    await press("9", "Delete");
    await click(/Submit/);
    await keydown("3");
    await keydown("Enter");
    await tick(4000);
    expect(pad()).toBeTruthy();
    expect(enabledPadButtons()).toEqual([]);
    expect(fact()?.textContent).toBe("2 + 6 =8");
    expect(factsCalls()).toHaveLength(2);
    await act(async () => release());
    expect(fact()?.textContent).toBe("3 × 7 =");
    await press("2", "1");
    await tick(200);
    await click(/Submit/);
    expect(factsCalls()[2].body).toEqual({ factId: facts[1].id, response: "21", browserMs: 200, answerToken: "answer-token-1" });
  });

  it("locks the submitted value after a dropped save until the same answer is retried", async () => {
    factsReplies.push(
      () => json(runningFacts()),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(0, 700)),
      () => json(runningFacts(1, 1200)),
    );
    await startWarmup();
    await press("8");
    await tick(500);
    await click(/Submit/);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(fact()?.textContent).toBe("2 + 6 =8");
    expect(enabledPadButtons()).toEqual([]);
    await press("Delete", "9");
    await keydown("Backspace");
    await keydown("9");
    await keydown("Enter");
    expect(fact()?.textContent).toBe("2 + 6 =8");
    expect(factsCalls()).toHaveLength(3);
    await tick(700);
    await click("Try again →");
    expect(factsCalls()[3]).toEqual(expect.objectContaining({ method: "POST", body: factsCalls()[1].body }));
    expect(fact()?.textContent).toBe("3 × 7 =");
    expect(enabledPadButtons()).toContain(button("9"));
  });

  it("moves on without resending when a recovery read confirms a dropped save", async () => {
    factsReplies.push(
      () => json(runningFacts()),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(1, 700)),
    );
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(fact()?.textContent).toBe("3 × 7 =");
    expect(alertShown()).toBeNull();
  });

  it("uses one 20-second budget for the failed submit and both recovery reads", async () => {
    factsReplies.push(
      () => json(runningFacts()),
      () => new Promise<Response>((_, reject) => setTimeout(() => reject(new TypeError("offline")), 10_000)),
      () => json({ error: "busy" }, 503),
      hang,
      () => json(runningFacts(1, 65_000)),
    );
    await startWarmup();
    await press("8");
    await click(/Submit/);
    await tick(10_000);
    await tick(FACTS_READ_BACKOFF_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    await tick(10_000 - FACTS_READ_BACKOFF_MS - 1);
    expect(alertShown()).toBeNull();
    await tick(1);
    expect(factsCalls().at(-1)?.signal?.aborted).toBe(true);
    expect(alertShown()).toBe("We couldn't check if your answer was saved. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    await tick(45_000);
    expect(factsCalls()).toHaveLength(4);
    expect(pad()).toBeNull();
    await click("Try again →");
    expect(factsCalls().at(-1)?.method).toBe("GET");
    expect(fact()?.textContent).toBe("3 × 7 =");
    expect(alertShown()).toBeNull();
  });

  it("ends a hung submit at 20 seconds and leaves the next read to the retry button", async () => {
    factsReplies.push(() => json(runningFacts()), hang);
    await startWarmup();
    await press("8");
    await click(/Submit/);
    await tick(20_000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST"]);
    expect(factsCalls().at(-1)?.signal?.aborted).toBe(true);
    expect(alertShown()).toBe("We couldn't check if your answer was saved. Try again, or go to Question 1.");
    await click("Try again →");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
  });

  it("drops a pending answer when the server advances past a skip without increasing the answered count", async () => {
    factsReplies.push(
      () => json(runningFacts()),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(1, 700, 0)),
      () => json(runningFacts(2, 1200, 1)),
    );
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(fact()?.textContent).toBe("3 × 7 =");
    expect(alertShown()).toBeNull();
    await press("2", "1");
    await click(/Submit/);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "POST"]);
    expect(factsCalls().at(-1)?.body).toMatchObject({ factId: facts[1].id, response: "21", answerToken: "answer-token-1" });
  });

  it.each(["not_current_fact", "already_answered"])("recovers %s by reading the current fact and token once", async (error) => {
    factsReplies.push(() => json(runningFacts()), () => json({ error }, 409), () => json(runningFacts(1, 5000)), () => json(runningFacts(2, 6000)));
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(fact()?.textContent).toBe("3 × 7 =");
    await press("2", "1");
    await click(/Submit/);
    expect(factsCalls().at(-1)?.body).toMatchObject({ factId: facts[1].id, response: "21", answerToken: "answer-token-1" });
  });

  it("says the last answer wasn't saved when a read confirms an early stop without it", async () => {
    factsReplies.push(() => json(runningFacts()), () => json({ error: "step_ended" }, 409),
      () => json({ ...stoppedFacts, endedBy: "early", elapsedMs: 1000 }));
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(factsCalls().at(-1)).toMatchObject({ method: "GET", url: FACTS_URL });
    expect(text()).toContain("Warm-up done.");
    expect(text()).toContain("Your last answer wasn't saved.");
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
  });

  it.each(["step_ended", "step_full"])("trusts a stopped read that includes the answer after a retry returns %s", async (error) => {
    factsReplies.push(
      () => json(runningFacts(1, 700, 0)),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(1, 1000, 0)),
      () => json({ error }, 409),
      () => json({ ...stoppedFacts, position: 2, answered: 1 }),
    );
    await startWarmup();
    await press("2", "1");
    await click(/Submit/);
    await click("Try again →");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "POST", "GET"]);
    expect(factsCalls()[3].body).toEqual(factsCalls()[1].body);
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).not.toMatch(/last answer|Try again/);
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
  });

  it("reports an unconfirmed answer when the save drops and recovery reads a timed stop", async () => {
    factsReplies.push(
      () => json(runningFacts(0, FACTS_LIMIT - 1000)),
      () => new Promise<Response>((_, reject) => setTimeout(() => reject(new TypeError("offline")), 200)),
      () => json(stoppedFacts),
    );
    await startWarmup();
    await press("8");
    await tick(900);
    await click(/Submit/);
    await tick(200);
    expect(text()).toContain("Warm-up done.");
    expect(text()).toContain("We couldn't check if your last answer was saved.");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
  });

  it.each([
    ["attempt_finished", 409, "Great job, Asha. You did it!"],
    ["attempt_expired", 410, "This test has expired."],
    ["facts_damaged", 500, "We couldn't check your warm-up answers."],
  ])("gives %s a plain recovery", async (error, status, message) => {
    factsReplies.push(() => json(runningFacts()), () => json({ error }, status));
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(text()).toContain(message);
    expect(factsCalls()).toHaveLength(2);
    if (error === "facts_damaged") {
      await click("Continue →");
      expect(prompt()).toBe("Question 1");
    }
  });

  it("says the warm-up couldn't open, with no pill, when the step is damaged before it runs", async () => {
    factsReplies.push(() => json({ error: "facts_damaged" }, 500));
    await startWarmup();
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).toContain("We couldn't open the warm-up.");
    expect(timer()).toBeNull();
  });

  it("keeps the frozen 0:00 pill and post-warm-up words when the step is damaged at cutoff", async () => {
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)), () => json({ error: "facts_damaged" }, 500));
    await startWarmup();
    await tick(1000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(text()).toContain("We couldn't check your warm-up answers.");
    expect(text()).not.toContain("couldn't open");
    await tick(5_000);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(factsCalls()).toHaveLength(2);
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
  });

  it("backs off once on a busy timeout read and waits for the child after a second busy reply", async () => {
    const busy = () => json({ error: "busy" }, 503);
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)), busy, busy, () => json(stoppedFacts));
    await startWarmup();
    await tick(1000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET"]);
    await tick(FACTS_READ_BACKOFF_MS - 1);
    expect(factsCalls()).toHaveLength(2);
    await tick(1);
    expect(factsCalls()).toHaveLength(3);
    expect(alertShown()).toContain("Try again");
    await tick(60_000);
    expect(factsCalls()).toHaveLength(3);
    expect(pad()).toBeNull();
    await click("Try again →");
    expect(text()).toContain("Warm-up done.");
  });

  it("bounds stop polling when the server keeps returning a running view", async () => {
    const behind = () => json(runningFacts(0, FACTS_LIMIT - 1000));
    factsReplies.push(behind, behind, behind, () => json(stoppedFacts));
    await startWarmup();
    await tick(1000);
    expect(factsCalls()).toHaveLength(2);
    await tick(FACTS_READ_BACKOFF_MS - 1);
    expect(factsCalls()).toHaveLength(2);
    await tick(1);
    expect(factsCalls()).toHaveLength(3);
    expect(alertShown()).toBe("We couldn't check if the warm-up ended. Try again, or go to Question 1.");
    await tick(120_000);
    expect(factsCalls()).toHaveLength(3);
    expect(buttons().map((button) => button.textContent)).toEqual(["Try again →", "Go to Question 1 →"]);
    await click("Try again →");
    expect(factsCalls()).toHaveLength(4);
    expect(prompt()).toBe("Warm-up done.");
  });

  it("checks for a stop without resending a locked answer when the timer expires", async () => {
    factsReplies.push(
      () => json(runningFacts(0, FACTS_LIMIT - 1000)),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(0, FACTS_LIMIT - 1000)),
      () => json(stoppedFacts),
    );
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(button("Try again →").disabled).toBe(false);
    await tick(1000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).toContain("We couldn't check if your last answer was saved.");
    expect(text()).not.toContain("Try again");
  });

  it("follows server progress found by a stop read without showing a false answer error", async () => {
    const behind = () => json(runningFacts(0, FACTS_LIMIT - 1000));
    factsReplies.push(behind, () => Promise.reject(new TypeError("offline")), behind, behind,
      () => json(runningFacts(1, FACTS_LIMIT - 1)),
      () => json({ ...stoppedFacts, position: 1, answered: 1 }));
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(alertShown()).toBe("We couldn't check if your answer was saved. Try again, or go to Question 1.");
    await tick(1000);
    await tick(FACTS_READ_BACKOFF_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET", "GET"]);
    expect(alertShown()).toBeNull();
    expect(text()).toContain("Finishing the warm-up");
    await tick(1);
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).not.toMatch(/check if|wasn't saved|Try again/);
  });

  it("keeps End warm-up available when a read shows the dropped end was not applied", async () => {
    factsReplies.push(
      () => json(runningFacts()),
      () => Promise.reject(new TypeError("offline")),
      () => json(runningFacts(0, 700)),
      () => json({ ...stoppedFacts, endedBy: "early", elapsedMs: 1000 }),
    );
    await startWarmup();
    await press("8");
    await click("End warm-up");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(alertShown()).toBe("We couldn't check if the warm-up ended.");
    expect(fact()?.textContent).toBe("2 + 6 =8");
    expect(enabledPadButtons()).toContain(submit());
    expect(liveButtons()).toContain("End warm-up");
    await click("End warm-up");
    expect(factsCalls().at(-1)).toMatchObject({ method: "POST", url: `${FACTS_URL}/end` });
    expect(prompt()).toBe("Warm-up done.");
    expect(alertShown()).toBeNull();
  });

  it.each([
    ["the stop", () => json({ ...stoppedFacts, endedBy: "early", elapsedMs: FACTS_LIMIT - 950 }), "Warm-up done."],
    ["no reply", hang, "We couldn't check if the warm-up ended. Try again, or go to Question 1."],
  ])("never says End failed when its reply is lost near cutoff and a later read finds %s", async (_, after, shown) => {
    let endedOnServer = false;
    factsReplies.push(
      () => json(runningFacts(0, FACTS_LIMIT - 1000)),
      () => {
        setTimeout(() => { endedOnServer = true; }, 50);
        return offline();
      },
      () => delayed(200, () => json(runningFacts(0, FACTS_LIMIT - 100))),
      after,
    );
    await startWarmup();
    await tick(900);
    await click("End warm-up");
    await tick(200);
    expect(endedOnServer).toBe(true);
    expect(alertShown()).toBeNull();
    expect(text()).toContain("Finishing the warm-up");
    expect(liveButtons()).toEqual([]);
    await tick(FACTS_READ_BACKOFF_MS);
    if (after === hang) await tick(FACTS_RECOVERY_LIMIT_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(text()).toContain(shown);
    expect(text()).not.toMatch(/didn't end|Press End/);
    // Every button shown can be pressed.
    expect(buttons().every((button) => !button.disabled)).toBe(true);
  });

  it("offers Question 1 when the facts route stays busy at cutoff, and a reload keeps it", async () => {
    const busy = () => json({ error: "busy" }, 503);
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)), busy, busy, busy, busy);
    await startWarmup();
    await tick(1000);
    await tick(FACTS_READ_BACKOFF_MS);
    expect(alertShown()).toBe("We couldn't check if the warm-up ended. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    await tick(5_000);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(factsCalls()).toHaveLength(3);
    await click("Try again →");
    await tick(FACTS_READ_BACKOFF_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET", "GET", "GET", "GET"]);
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    await click("Go to Question 1 →");
    expect(prompt()).toBe("Question 1");
    expect(factsCalls()).toHaveLength(5);
    await act(async () => root.unmount());
    root = createRoot(host);
    await resume({ kind: "tab", attemptId: ID });
    expect(prompt()).toBe("Question 1");
    expect(factsCalls()).toHaveLength(5);
  });

  it("never waits for a stop check past the near-cutoff submit's 20-second budget", async () => {
    factsReplies.push(
      () => delayed(19_500, () => json(runningFacts())),
      offline,
      () => delayed(19_900, () => json(runningFacts(1, 100_000))),
      hang,
    );
    await startWarmup();
    await tick(19_500);
    await tick(99_500);
    await press("8");
    await click(/Submit/);
    const submittedAt = performance.now();
    await tick(19_899);
    expect(text()).toContain("Finishing the warm-up");
    expect(liveButtons()).toEqual([]);
    // The stop check is due after the budget runs out, so the buttons come with the reply instead of a wait.
    await tick(1);
    await tick(0);
    expect(performance.now() - submittedAt).toBeLessThanOrEqual(20_500);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(alertShown()).toBe("We couldn't check if the warm-up ended. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    await tick(30_000);
    expect(factsCalls()).toHaveLength(3);
  });

  it("fits the wait for a late stop check and its read into one 20-second budget from cutoff", async () => {
    factsReplies.push(() => delayed(19_500, () => json(runningFacts())), hang);
    await startWarmup();
    await tick(19_500);
    await tick(100_500);
    const cutoffAt = performance.now();
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(text()).toContain("Finishing the warm-up");
    await tick(19_500);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET"]);
    expect(liveButtons()).toEqual([]);
    await tick(500);
    expect(performance.now() - cutoffAt).toBe(FACTS_RECOVERY_LIMIT_MS);
    expect(factsCalls().at(-1)?.signal?.aborted).toBe(true);
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
  });

  it("checks an answer whose reply comes after the pad closed instead of offering to send it again", async () => {
    factsReplies.push(
      () => delayed(500, () => json(runningFacts(0, FACTS_LIMIT - 2000))),
      offline,
      () => delayed(200, () => json(runningFacts(0, FACTS_LIMIT - 100))),
      () => json(stoppedFacts),
    );
    await startWarmup();
    await tick(500);
    await press("8");
    await tick(1400);
    await click(/Submit/);
    await tick(200);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(alertShown()).toBeNull();
    expect(text()).toContain("Finishing the warm-up");
    expect(liveButtons()).toEqual([]);
    await tick(400);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).toContain("We couldn't check if your last answer was saved.");
  });

  it.each([
    ["a start", () => startWarmup()],
    ["a reload", () => resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(1) })],
  ])("offers Question 1 when the warm-up stays busy on %s", async (opening, open) => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    const busy = () => json({ error: "busy" }, 503);
    factsReplies.push(busy, busy, busy);
    await open();
    await tick(FACTS_READ_BACKOFF_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(opening === "a start" ? ["POST", "GET", "GET"] : ["GET", "GET"]);
    expect(alertShown()).toBe("Something went wrong opening the warm-up. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(timer()).toBeNull();
    await click("Go to Question 1 →");
    expect(prompt()).toBe("Question 1");
  });

  it.each([
    ["a failed read", offline, "We couldn't check if your answer was saved. Try again, or go to Question 1."],
    ["an unsaved answer", () => json(runningFacts(0, FACTS_LIMIT - 5000)), "We couldn't check if your answer was saved. Try again, or go to Question 1."],
  ])("keeps the clock running after %s before cutoff and checks for the stop when it comes", async (_, recovery, shown) => {
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 5000)), offline, recovery, () => json(stoppedFacts));
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(alertShown()).toBe(shown);
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(timer()?.textContent).toBe("Warm-up · 0:05");
    await tick(1000);
    expect(timer()?.textContent).toBe("Warm-up · 0:04");
    expect(factsCalls()).toHaveLength(3);
    await tick(4000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(text()).toContain("We couldn't check if your last answer was saved.");
  });

  it("never asks for a press on a disabled button while a retry or Question 1 is opening", async () => {
    const busy = () => json({ error: "busy" }, 503);
    factsReplies.push(busy, busy, busy, () => delayed(1000, () => busy()), busy);
    await startWarmup();
    await tick(FACTS_READ_BACKOFF_MS);
    await click("Try again →");
    expect(liveButtons()).toEqual([]);
    expect(text()).toContain("Checking…");
    expect(text()).not.toMatch(/Try again,|go to Question 1\./);
    expect(alertShown()).toBeNull();
    await tick(1000);
    await tick(FACTS_READ_BACKOFF_MS);
    expect(alertShown()).toBe("Something went wrong opening the warm-up. Try again, or go to Question 1.");
    reads.push(() => delayed(1000, () => json(asking(1))));
    await click("Go to Question 1 →");
    expect(liveButtons()).toEqual([]);
    expect(text()).toContain("Opening Question 1…");
    expect(text()).not.toMatch(/Try again,|go to Question 1\./);
    await tick(1000);
    expect(prompt()).toBe("Question 1");
  });

  it.each(["Continue →", "Go to Question 1 →"])("aborts the placement read when the screen closes during %s", async (label) => {
    const error = vi.spyOn(console, "error");
    const busy = () => json({ error: "busy" }, 503);
    if (label !== "Continue →") factsReplies.push(busy, busy, busy);
    await startWarmup();
    await tick(FACTS_READ_BACKOFF_MS);
    reads.push(hang);
    await click(label);
    const read = calls.at(-1);
    expect(read).toMatchObject({ method: "GET", url: `/api/assessment-v2/attempts/${ID}` });
    expect(read?.signal?.aborted).toBe(false);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(read?.signal?.aborted).toBe(true);
    await tick(45_000);
    expect(text()).toBe("");
    expect(error).not.toHaveBeenCalled();
  });

  it("sends no request and changes nothing after the screen closes", async () => {
    factsReplies.push(() => json(runningFacts()), offline, () => json({ error: "busy" }, 503), hang);
    await startWarmup();
    await press("8");
    await click(/Submit/);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await tick(FACTS_READ_BACKOFF_MS);
    await tick(FACTS_RECOVERY_LIMIT_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    expect(factsCalls().at(-1)?.signal?.aborted).toBe(true);
  });

  it("keeps the opening request alive through StrictMode's second ref attach", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    factsReplies.push(() => delayed(100, () => json(runningFacts(1, 51_000))));
    const props: PlacementTestProps = { mode: "resume", phone: false, opening: { kind: "test", attemptId: ID, token: TOKEN, view: asking(1) } };
    await act(async () => root.render(createElement(StrictMode, null, createElement(PlacementTestV2, props))));
    expect(factsCalls()).toHaveLength(1);
    expect(factsCalls()[0].signal?.aborted).toBe(false);
    await tick(100);
    expect(fact()?.textContent).toBe("3 × 7 =");
    expect(enabledPadButtons()).toContain(button("9"));
  });

  it("never starts the warm-up clock after the child leaves a resumed attempt", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    const error = vi.spyOn(console, "error");
    factsReplies.push(() => delayed(1000, () => json({ status: "not_started", seconds: 120 })), () => json(runningFacts()));
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(1) });
    expect(factsCalls().map(({ method }) => method)).toEqual(["GET"]);
    const signal = factsCalls()[0].signal;
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(signal?.aborted).toBe(true);
    await tick(1000);
    await tick(FACTS_RECOVERY_LIMIT_MS);
    expect(factsCalls().map(({ method }) => method)).toEqual(["GET"]);
    expect(text()).toBe("");
    expect(error).not.toHaveBeenCalled();
  });

  it("reloads into the current fact and remaining time from GET with this tab's attempt token", async () => {
    factsReplies.push(() => json(runningFacts()));
    await startWarmup();
    await act(async () => root.unmount());
    root = createRoot(host);
    reads.push(asking(1));
    factsReplies.push(() => json(runningFacts(1, 51_000)));
    await resume({ kind: "tab", attemptId: ID });
    expect(factsCalls().map(({ method, auth }) => [method, auth])).toEqual([["POST", `Bearer ${TOKEN}`], ["GET", `Bearer ${TOKEN}`]]);
    expect(timer()?.textContent).toBe("Warm-up · 1:09");
    expect(fact()?.textContent).toBe("3 × 7 =");
  });

  it("subtracts a delayed start reply from the time the pad stays open", async () => {
    let release = () => {};
    factsReplies.push(
      () => new Promise<Response>((resolve) => { release = () => resolve(json(runningFacts(0, FACTS_LIMIT - 2000))); }),
      () => json(stoppedFacts),
    );
    await startWarmup();
    await tick(1000);
    await act(async () => release());
    expect(timer()?.textContent).toBe("Warm-up · 0:01");
    await press("8");
    expect(enabledPadButtons()).toContain(submit());
    await tick(1000);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(pad()).toBeTruthy();
    expect(enabledPadButtons()).toEqual([]);
    await keydown("Enter");
    await tick(1000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET"]);
    expect(text()).toContain("Warm-up done.");
  });

  const malformed = [
    {},
    { status: "paused", seconds: 120 },
    { status: "not_started" },
    { ...runningFacts(), facts: undefined },
    { ...runningFacts(), facts: [{ id: "f0-2p6" }] },
    { ...runningFacts(), answerToken: undefined },
    { status: "ended", seconds: 120 },
  ];

  it.each(malformed)("treats the success %j as a failed read when the warm-up opens", async (body) => {
    factsReplies.push(() => json(body), () => json(body));
    await startWarmup();
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "GET"]);
    expect(alertShown()).toBe("Something went wrong opening the warm-up. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(text()).not.toContain("Opening the warm-up");
    await click("Go to Question 1 →");
    expect(prompt()).toBe("Question 1");
  });

  it.each(malformed)("treats the success %j as a failed stop check and offers the buttons inside the budget", async (body) => {
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)), ...Array.from({ length: 4 }, () => () => json(body)));
    await startWarmup();
    const startedAt = performance.now();
    await tick(1000);
    expect(alertShown()).toBe("We couldn't check if the warm-up ended. Try again, or go to Question 1.");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    expect(performance.now() - startedAt).toBeLessThan(1000 + FACTS_RECOVERY_LIMIT_MS);
    await click("Try again →");
    expect(liveButtons()).toEqual(["Try again →", "Go to Question 1 →"]);
    await tick(30_000);
    expect(factsCalls()).toHaveLength(3);
    await click("Go to Question 1 →");
    expect(prompt()).toBe("Question 1");
  });

  it("checks for the stop when a delayed same-slot recovery reply puts the deadline in the past", async () => {
    factsReplies.push(
      () => json(runningFacts(0, FACTS_LIMIT - 5000)),
      offline,
      () => delayed(3000, () => json(runningFacts(0, FACTS_LIMIT - 2000))),
      () => json(stoppedFacts),
    );
    await startWarmup();
    await press("8");
    await click(/Submit/);
    await tick(3000);
    // Asked for 3 seconds ago with 2 seconds left: the pad has closed, so the answer is checked by the stop, never offered again.
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(alertShown()).toBeNull();
    expect(text()).toContain("Finishing the warm-up");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
    await tick(2000);
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(prompt()).toBe("Warm-up done.");
    expect(text()).toContain("We couldn't check if your last answer was saved.");
  });

  it("goes to Question 1 from a lost End reply whose read still finds the warm-up running, ending it on the way", async () => {
    factsReplies.push(() => json(runningFacts()), offline, () => json(runningFacts(0, 700)), () => json({ ...stoppedFacts, endedBy: "early", elapsedMs: 1000 }));
    await startWarmup();
    await click("End warm-up");
    expect(alertShown()).toBe("We couldn't check if the warm-up ended.");
    expect(liveButtons()).toEqual(expect.arrayContaining(["End warm-up", "Go to Question 1 →"]));
    reads.push(() => delayed(500, () => json(asking(1))));
    await click("Go to Question 1 →");
    expect(factsCalls().map(({ method, url }) => [method, url])).toEqual([["POST", FACTS_URL], ["POST", `${FACTS_URL}/end`], ["GET", FACTS_URL], ["POST", `${FACTS_URL}/end`]]);
    expect(text()).toContain("Opening Question 1…");
    expect(alertShown()).toBeNull();
    expect(liveButtons()).not.toContain("Go to Question 1 →");
    await tick(500);
    expect(calls.at(-1)).toMatchObject({ method: "GET", url: `/api/assessment-v2/attempts/${ID}` });
    expect(prompt()).toBe("Question 1");
  });

  it("says Question 1 didn't open when the server stays unreachable after a lost End, and opens it on Try again", async () => {
    factsReplies.push(() => json(runningFacts()), offline, () => json(runningFacts(0, 700)), hang, () => json({ ...stoppedFacts, endedBy: "early", elapsedMs: 25_000 }));
    await startWarmup();
    await click("End warm-up");
    reads.push(() => offline());
    await click("Go to Question 1 →");
    await tick(FACTS_RECOVERY_LIMIT_MS - 1);
    expect(text()).toContain("Opening Question 1…");
    await tick(1);
    expect(factsCalls().at(-1)?.signal?.aborted).toBe(true);
    expect(alertShown()).toBe("Something went wrong opening the placement questions. Try again.");
    expect(liveButtons()).toContain("Try again →");
    await click("Try again →");
    expect(prompt()).toBe("Question 1");
  });

  it("starts the warm-up when Try again after a failed resume read finds it not started", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    factsReplies.push(offline, () => json({ status: "not_started", seconds: 120 }), () => json(runningFacts()));
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(1) });
    expect(alertShown()).toBe("Something went wrong opening the warm-up. Try again, or go to Question 1.");
    await click("Try again →");
    expect(factsCalls().map(({ method }) => method)).toEqual(["GET", "GET", "POST"]);
    expect(alertShown()).toBeNull();
    expect(fact()?.textContent).toBe("2 + 6 =");
    expect(timer()?.textContent).toBe("Warm-up · 2:00");
  });

  it("says Question 1 is opening while the Warm-up done Continue waits", async () => {
    await startWarmup();
    expect(prompt()).toBe("Warm-up done.");
    reads.push(() => delayed(1000, () => json(asking(1))));
    await click("Continue →");
    expect(button("Continue →").disabled).toBe(true);
    expect(host.querySelector('p[role="status"]')?.textContent).toBe("Opening Question 1…");
    await tick(1000);
    expect(prompt()).toBe("Question 1");
  });

  it("closes the pad at zero and lets an in-flight answer finish inside the server's late margin", async () => {
    let release = () => {};
    factsReplies.push(() => json(runningFacts(0, FACTS_LIMIT - 1000)),
      () => new Promise<Response>((resolve) => { release = () => resolve(json({ ...stoppedFacts, answered: 1, position: 1 })); }));
    await startWarmup();
    await press("8");
    await tick(900);
    expect(enabledPadButtons()).toContain(submit());
    await click(/Submit/);
    await tick(100);
    expect(timer()?.textContent).toBe("Warm-up · 0:00");
    expect(pad()).toBeTruthy();
    expect(enabledPadButtons()).toEqual([]);
    await tick(180);
    expect(pad()).toBeNull();
    expect(text()).toContain("Finishing the warm-up");
    expect(buttons()).toHaveLength(0);
    await act(async () => release());
    expect(text()).toContain("Warm-up done.");
    expect(text()).not.toContain("Your last answer wasn't saved.");
    expect(factsCalls().map(({ method }) => method)).toEqual(["POST", "POST"]);
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
  });
});

describe("a question", () => {
  it.each([
    ["19-2=□", "number", "19-2=", 0, 1],
    ["79×65=□", "number", "79 × 65 =", 0, 1],
    ["□ + 4 = 9", "number", " + 4 = 9", 1, 1],
    ["3×□=12", "number", "3×=12", 1, 1],
    ["2/4=□/8", "number", "2/4=/8", 1, 1],
    ["1/2=3/□", "number", "1/2=3/", 1, 1],
    ["1/2=□/□", "fraction", "1/2=", 0, 2],
    ["2/4=□", "fraction", "2/4=", 0, 2],
    ["32⁄14=□", "mixed_number", "32⁄14=", 0, 3],
    ["4 < □ < 6", "number", "4 <  < 6", 1, 1],
    ["□/8 + □/8 = 1", "fraction", "/8 + /8 = 1", 2, 2],
    ["81 ÷ 9 = □", "number", "81 ÷ 9 =", 0, 2],
    ["458 ÷ 4 = □ R □", "quotient_remainder", "458 ÷ 4 =", 0, 2],
    ["□\n9)81", "number", "981", 0, 2],
    ["□R□\n4)458", "quotient_remainder", "4458", 0, 2],
    ["79\n×65", "number", "79×65", 0, 1],
    ["37\n+27", "number", "37\n+27", 0, 1],
    ["145\n-18", "number", "145\n-18", 0, 1],
    ["y=2x+1; x+y=10:□", "solution_pair", "y=2x+1; x+y=10:", 0, 2],
    ["x+y+z=6; x+2y+3z=14; x+3y+7z=28", "solution_triple", "x+y+z=6\nx+2y+3z=14\nx+3y+7z=28", 0, 3],
    ["4x + 3 + 2x=□", "collected_polynomial", "4x + 3 + 2x=", 0, 1],
    ["10x − 18=□", "complete_factorization", "10x − 18=", 0, 1],
    ["What is half of 4?", "number", "What is half of 4?", 0, 1],
  ] as const)("renders the answer controls for %j", async (printed, form, displayed, inline, total) => {
    const view = asking(2, form);
    view.question.question.prompt = printed;
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view });
    const question = host.querySelector(".pv2-question")!;
    expect(question.textContent).toBe(displayed);
    expect(question.classList.contains("pv2-story")).toBe(false);
    expect(question.querySelectorAll(".pv2-box")).toHaveLength(inline);
    expect(host.querySelectorAll(".pv2-box, input.pv2-input")).toHaveLength(total);
    if (displayed.endsWith("=") && inline === 0) {
      expect(question.closest(".pv2-inline-equation")?.querySelectorAll(".pv2-box, input.pv2-input")).toHaveLength(total);
    }
  });

  it("types a missing numerator into the equation and submits only that numerator", async () => {
    const view = asking(2);
    view.question.question.prompt = "2/4=□/8";
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view });
    await keydown("4");
    expect(prompt()).toBe("2/4=4/8");
    await keydown("Enter");
    expect(answerCalls()[0]?.body).toMatchObject({ boxes: ["4"] });
  });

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
    ["quotient_remainder", ["7", "ArrowRight", "."], ["7", ""], true],
  ])("on a %s question the keyboard keys %j show %j, Submit on: %s", async (form, typed, shown, ready) => {
    forms = [form];
    await startTest();
    for (const key of typed) await keydown(key);
    expect(boxValues()).toEqual(shown);
    expect(submit().disabled).toBe(!ready);
  });

  it("fills all three mixed-number boxes by keyboard and submits them in order", async () => {
    forms = ["mixed_number"];
    await startTest();
    expect(host.querySelector('[aria-label="Mixed number answer"]')).not.toBeNull();
    expect(text()).toContain("Write a mixed number.");
    expect(submit().disabled).toBe(true);
    for (const key of ["2", "ArrowRight", "1", "ArrowDown", "4"]) await keydown(key);
    expect(boxValues()).toEqual(["2", "1", "4"]);
    expect(submit().disabled).toBe(false);
    await act(async () => submit().click());
    expect(calls.at(-1)?.body).toMatchObject({ questionId: "q-1", boxes: ["2", "1", "4"] });
  });

  it("renders a placement story as prose and submits x and y in order", async () => {
    const view = asking(2, "solution_pair");
    view.question.question.prompt = "The test shelf holds x red blocks and y blue blocks. The red blocks outnumber the blue by 2. There are 8 blocks in all. What are x and y?";
    view.question.presentation = "story";
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view });
    expect(host.querySelector(".pv2-story")?.textContent).toBe(view.question.question.prompt);
    const fields = [...host.querySelectorAll<HTMLInputElement>(".pv2-coordinate-fields input")];
    expect(fields.map((input) => input.labels?.[0].textContent)).toEqual(["x", "y"]);
    await type(fields[0], "5");
    expect(submit().disabled).toBe(true);
    await type(fields[1], "3");
    await act(async () => fields[1].form!.requestSubmit());
    expect(answerCalls()[0]?.body).toMatchObject({ boxes: ["5", "3"] });
  });

  it("requires x, y and z and submits their exact values through the form", async () => {
    forms = ["solution_triple"];
    await startTest({ phone: true });
    const fields = [...host.querySelectorAll<HTMLInputElement>(".pv2-coordinate-fields input")];
    expect(fields.map((input) => input.labels?.[0].textContent)).toEqual(["x", "y", "z"]);
    await type(fields[0], "-2");
    await type(fields[1], "3/4");
    expect(submit().disabled).toBe(true);
    await type(fields[2], "5");
    expect(submit().disabled).toBe(false);
    await act(async () => fields[2].form!.requestSubmit());
    expect(answerCalls()[0]?.body).toMatchObject({ questionId: "q-1", boxes: ["-2", "3/4", "5"] });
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
    expect(calls.slice(-2).map((c) => `${c.method} ${c.url.replace(/.*attempts/, "")}`)).toEqual([`POST /${ID}/answers`, `GET /${ID}`]);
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

  it.each([
    ["server failure", () => json({ error: "store_failed", message: "The test cannot be saved right now." }, 503)],
    ["malformed success", () => json({ status: "completed" })],
  ] as const)("keeps the same answer through a %s, reading once to see it was not stored", async (_, reply) => {
    await startTest();
    answers.push(reply);
    reads.push(nth(1));
    await press("4", "2");
    await act(async () => submit().click());
    expect(alertShown()).toBe(SAVE_FAILED);
    expect(prompt()).toBe("Question 1");
    await tryEdits();
    expect(boxValues()).toEqual(["42"]);
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(answerCalls()).toHaveLength(1);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2); // Continue and the failed answer's read.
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
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1); // Continue only.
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
    await resume({ kind: "end", attemptId: ID, token: TOKEN, finished: FINISHED });
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job. You did it!");
  });
});

describe("resuming", () => {
  it.each(["tab", "signed-in"])("reloads straight into Question 1 after continuing from the warm-up (%s)", async (kind) => {
    const signedIn: ResumeOpening = { kind: "test", attemptId: ID, token: null, view: asking(1) };
    if (kind === "tab") await startWarmup();
    else {
      localStorage.setItem(localChildNameKey(ID), "Asha");
      await resume(signedIn);
    }
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
    const callsBeforeReload = factsCalls();
    await act(async () => root.unmount());
    root = createRoot(host);
    await resume(kind === "tab" ? { kind: "tab", attemptId: ID } : signedIn);
    expect(prompt()).toBe("Question 1");
    expect(factsCalls()).toEqual(callsBeforeReload);
    expect(answerCalls()).toHaveLength(0);
  });

  it("asks for Continue again on reload before the first placement answer when session storage throws", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("Storage blocked"); });
    const opening: ResumeOpening = { kind: "test", attemptId: ID, token: null, view: asking(1) };
    await resume(opening);
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
    await act(async () => root.unmount());
    root = createRoot(host);
    await resume(opening);
    expect(prompt()).toBe("Warm-up done.");
    expect(factsCalls().map(({ method }) => method)).toEqual(["GET", "GET"]);
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
    expect(answerCalls()).toHaveLength(0);
  });

  it("goes straight to the next question when this device keeps the name", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(6) });
    expect(prompt()).toBe("Question 6");
  });

  // UNI-411: a test started from Account belongs to a saved child. The page has the child's saved name, so it never asks.
  it("never asks for the child's name on a signed-in parent's own attempt, and goes straight to the question", async () => {
    await resume({ kind: "test", attemptId: ID, token: null, view: asking(6), childName: "Alex" });
    expect(host.querySelector("#pv2-child-name")).toBeNull();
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

  it("shows the missing-link notice on an anonymous reload when storage is blocked", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("Storage blocked"); });
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("Storage blocked"); });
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
    await click("Continue →");
    expect(prompt()).toBe("Question 1");
    expect(text()).not.toContain("Email me a link to finish later");
    await press("5");
    await act(async () => submit().click());
    expect(answerCalls()[0]).toMatchObject({ url: `/api/assessment-v2/attempts/${ID}/answers`, auth: null });
    expect(prompt()).toBe("Question 2");
    expect(sessionStorage.getItem(tabTokenKey(ID))).toBeNull();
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
  const codeInput = () => host.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')!;
  const eyebrow = () => host.querySelector(".pv2-eyebrow")?.textContent;
  const heading = () => host.querySelector(".pv2-ask-h")?.textContent;
  const claimCalls = () => calls.filter((c) => c.url.endsWith("/claim"));
  const previewCalls = () => calls.filter((c) => c.url.endsWith("/report"));
  const parentNameInput = () => host.querySelector<HTMLInputElement>('input[autocomplete="name"]');
  const select = () => host.querySelector<HTMLSelectElement>("select")!;
  const choose = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(), value);
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });

  /** A new test to its End screen, then the parent's card. */
  async function finishTest(account?: { parentId: string; email: string }) {
    if (account) {
      await render({ mode: "new", phone: false, account });
      await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
      await click("5");
      await click(/^Continue/);
      await click(/I understand/);
      await click("Continue →");
    } else await startTest();
    answers.push(() => json(finished));
    await press("5");
    await act(async () => submit().click());
  }
  const signIn = async () => {
    await type(emailInput(), "Parent@example.com");
    await click(/Email me a code/);
    await type(codeInput(), "123456");
    await click(/^Sign in/);
  };
  /** Through the card (signing in when signed out) and the region step to the first goal question. */
  async function toGoals({ signedIn = false } = {}) {
    if (!signedIn) await signIn();
    await typePhone();
    await click("Continue →");
    await choose("BC");
    await click("Next →");
  }
  const goalAnswers = () => click("Catch up to grade level");
  const profile = { firstName: "Asha", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up" } };
  const account = { accountId: ID, accountEmail: "parent@example.com", phone: "+16045550123" };

  it("asks where to send the report and verifies the email code on the End screen card first (P1)", async () => {
    await finishTest();
    expect(host.querySelector('[data-part="parent-details"] h2')?.textContent).toBe("Where should we send Asha's placement report?");
    expect(document.activeElement).toBe(host.querySelector(".pv2-end-title"));
    expect(emailInput().readOnly).toBe(false);
    await type(emailInput(), "Typo@example.com");
    await click(/Email me a code/);
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "typo@example.com", options: { shouldCreateUser: true } });
    auth.verifyOtp.mockResolvedValueOnce({ data: { user: null, session: null }, error: { code: "otp_expired", status: 403 } });
    await type(codeInput(), "111111");
    await click(/^Sign in/);
    expect(alertShown()).toContain("This code is not correct, or it has expired.");
    expect(heading()).toBeUndefined();
    await click("Use a different email");
    await signIn();
    expect(auth.verifyOtp).toHaveBeenLastCalledWith({ email: "parent@example.com", token: "123456", type: "email" });
    // The verified card stays for the phone number, which sits directly under the read-only parent email.
    expect(host.querySelector('[data-part="parent-details"] h2')?.textContent).toBe("Where should we send Asha's placement report?");
    expect(heading()).toBeUndefined();
    expect(document.activeElement).toBe(phoneInput());
    await typePhone();
    await click("Continue →");
    expect(heading()).toBe("Where do you live?");
    expect(previewCalls()).toHaveLength(0);
    expect(claimCalls()).toHaveLength(0);
  });

  it("opens a returning parent's report after claim without asking for or overwriting their name", async () => {
    await finishTest();
    await toGoals();
    expect(familyRow).toHaveBeenCalledWith(ID);
    expect(parentNameInput()).toBeNull();
    await goalAnswers();
    expect(previewCalls()).toHaveLength(0);
    expect(claimCalls()).toEqual([expect.objectContaining({ body: { ...profile, ...account }, auth: `Bearer ${TOKEN}` })]);
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
    expect(host.querySelector(".report-v2-card")).toBeNull();
  });

  it("asks a new verified parent for one name on the email step and accepts a single name", async () => {
    familyRow.mockResolvedValue({ data: null, error: null });
    await finishTest();
    expect(parentNameInput()).toBeNull();
    expect(familyRow).not.toHaveBeenCalled();
    await signIn();
    const field = parentNameInput()!;
    expect(field.labels?.[0].textContent).toBe("Parent name");
    expect(field.value).toBe("");
    expect(emailInput().readOnly).toBe(true);
    expect(button("Continue →").disabled).toBe(true);
    expect(claimCalls()).toHaveLength(0);
    await type(field, " Priya ");
    await toGoals({ signedIn: true });
    await goalAnswers();
    expect(claimCalls().map((c) => c.body)).toEqual([{ ...profile, ...account, parentName: "Priya" }]);
    expect(previewCalls()).toHaveLength(0);
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it("returns to the email step if the claim detects that the parent record went away", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "parent_name_required" }, 409));
    await goalAnswers();
    expect(parentNameInput()?.labels?.[0].textContent).toBe("Parent name");
    expect(nav.push).not.toHaveBeenCalled();
    await type(parentNameInput()!, "Priya");
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toEqual({ ...profile, ...account, parentName: "Priya" });
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  it.each([null, { user: { id: "other-parent" } }])("asks for an email code when the captured account session changed to %j", async (session) => {
    await finishTest({ parentId: ID, email: "parent@example.com" });
    auth.getSession.mockResolvedValueOnce({ data: { session }, error: null });
    await typePhone();
    await click("Continue →");
    expect(emailInput().readOnly).toBe(false);
    expect(familyRow).not.toHaveBeenCalled();
    expect(claimCalls()).toHaveLength(0);
    // The number typed before the session changed is kept, so verifying again goes straight on.
    await signIn();
    expect(heading()).toBe("Where do you live?");
  });

  it("keeps a phone number corrected after a changed session for the child choice that follows", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "session_changed", message: "Sign in again to save this report." }, 409));
    await goalAnswers();
    expect(emailInput().readOnly).toBe(false);
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    familyRow.mockResolvedValue({ data: null, error: null });
    await signIn();
    await typePhone("+16045550199");
    await type(parentNameInput()!, "Priya");
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ phone: "+16045550199" });
    await act(async () => childRadio(0).click());
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ phone: "+16045550199" });
  });

  it("sends a phone number edited while the account check runs, not the one shown when it began", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "session_changed", message: "Sign in again to save this report." }, 409));
    await goalAnswers();
    let found!: (row: unknown) => void;
    familyRow.mockImplementationOnce(() => new Promise((resolve) => { found = resolve; }));
    await signIn();
    // The lookup is still running: the parent corrects the kept number before it answers.
    await typePhone("+16045550177");
    await act(async () => found({ data: { id: ID, name: "Morgan" }, error: null }));
    expect(claimCalls().at(-1)?.body).toMatchObject({ phone: "+16045550177" });
  });

  it("asks for email verification if sign-out races the parent lookup", async () => {
    await finishTest();
    familyRow.mockResolvedValueOnce({ data: null, error: { code: "not_authorized" } });
    auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: ID } } }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null });
    await signIn();
    expect(emailInput().readOnly).toBe(false);
    expect(claimCalls()).toHaveLength(0);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("retries a failed parent lookup on the email step without sending another code", async () => {
    familyRow.mockResolvedValueOnce({ data: null, error: { code: "unavailable" } });
    await finishTest();
    await signIn();
    expect(alertShown()).toBe("We could not check your account. Try again.");
    expect(claimCalls()).toHaveLength(0);
    await typePhone();
    await click("Try again →");
    expect(heading()).toBe("Where do you live?");
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it("says a stale tab's report is already saved for another child and opens that report", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    await goalAnswers();
    claims.push(() => json({ error: "saved_for_other_child", message: "This report was already saved for Kai.", savedChildName: "Kai" }, 409));
    await act(async () => childRadio(2).click());
    await click("Continue →");
    expect(text()).toContain("This report was already saved for Kai.");
    expect(host.querySelector<HTMLAnchorElement>(`a[href="/account/report/${ID}"]`)?.textContent).toBe("Open Kai's report →");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("keeps the chooser open for a full family with Add a new child turned off, then saves to the child picked", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    await goalAnswers();
    const message = "An account can have up to 8 children. Choose one of your children to save this report.";
    claims.push(() => json({ error: "too_many_children", message, children: familyChildren }, 409));
    await act(async () => childRadio(3).click());
    await click("Continue →");
    expect(alertShown()).toBe(message);
    expect(childChoices().map((label) => label.textContent?.trim())).toEqual([
      "aShA, Grade 5, added September 8, 2026", "Asha, Grade 5, added October 11, 2026",
      "Leo, Grade 6, added October 20, 2026", "Add a new child (your account is full)",
    ]);
    expect(childRadio(3).disabled).toBe(true);
    expect(childRadio(3).checked).toBe(false);
    expect(button("Continue →").disabled).toBe(true);
    await act(async () => childRadio(2).click());
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ existingChildId: "child-three" });
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it("keeps a removed child's report closed and links to the account", async () => {
    await finishTest();
    await toGoals();
    const message = "This report was saved for a child who is being removed from your account, so it cannot be opened.";
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    await goalAnswers();
    claims.push(() => json({ error: "saved_child_unavailable", message }, 409));
    await act(async () => childRadio(1).click());
    await click("Continue →");
    expect(alertShown()).toBe(message);
    expect(host.querySelector("article")).toBeNull();
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    expect(host.querySelector<HTMLAnchorElement>('a[href="/account"]')?.textContent).toBe("Go to your account →");
    expect(host.querySelector(`a[href="/account/report/${ID}"]`)).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("allows Email me a code only once the email looks valid (P2)", async () => {
    await finishTest();
    const send = () => button(/Email me a code/);
    expect(send().disabled).toBe(true);
    for (const invalid of ["parent@example", "parent@example..com", ".parent@example.com", "parent.@example.com", "par..ent@example.com", "parent@-example.com", "parent@example.com."]) {
      await type(emailInput(), invalid);
      expect(send().disabled).toBe(true);
    }
    // Enter submits the form even with the button off: the address is refused there too, and nothing is sent.
    await type(emailInput(), "parent@example..com");
    await act(async () => emailInput().form!.requestSubmit());
    expect(text()).toContain("Enter a valid email.");
    await type(emailInput(), " Parent@Example.com ");
    expect(send().disabled).toBe(false);
    await type(emailInput(), "");
    expect(send().disabled).toBe(true);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  const familyChildren = [
    { id: "child-one", firstName: " aShA ", grade: 5, createdAt: "2026-09-08T12:00:00Z", unavailable: false },
    { id: "child-two", firstName: "Asha", grade: 5, createdAt: "2026-10-11T12:00:00Z", unavailable: false },
    { id: "child-three", firstName: "Leo", grade: 6, createdAt: "2026-10-20T12:00:00Z", unavailable: false },
  ];
  const childChoices = () => [...host.querySelectorAll<HTMLLabelElement>('[role="radiogroup"] label')];
  const childRadio = (index: number) => childChoices()[index].querySelector<HTMLInputElement>("input")!;

  it.each([false, true])("lists every child with a date, preselects no ambiguous name, and sends the explicit choice (create new: %s)", async (createNew) => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    await goalAnswers();
    expect(host.querySelector('[data-part="claim-details"] [role="radiogroup"]')).not.toBeNull();
    expect(text()).toContain("Which child is this report for?");
    expect(childChoices().map((label) => label.textContent?.trim())).toEqual([
      "aShA, Grade 5, added September 8, 2026", "Asha, Grade 5, added October 11, 2026",
      "Leo, Grade 6, added October 20, 2026", "Add a new child",
    ]);
    expect(childChoices().map((label) => label.querySelector("input")!.checked)).toEqual([false, false, false, false]);
    expect(button("Continue →").disabled).toBe(true);
    expect(claimCalls()).toHaveLength(1);
    await act(async () => childRadio(createNew ? 3 : 2).click());
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toEqual({
      region: profile.region, goals: profile.goals, ...account,
      ...(createNew ? { firstName: "Asha", createNewChild: true } : { existingChildId: "child-three" }),
    });
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it("preselects the one matching child, and offers only Add a new child to a family with none left", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "choose_child", children: familyChildren.slice(1) }, 409));
    await goalAnswers();
    expect(childRadio(0).checked).toBe(true);
    claims.push(() => json({ error: "choose_child", children: [] }, 409));
    await act(async () => childRadio(1).click());
    await click("Continue →");
    expect(childChoices().map((label) => label.textContent?.trim())).toEqual(["Add a new child"]);
    expect(childRadio(0).checked).toBe(true);
    expect(claimCalls()).toHaveLength(2);
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ firstName: "Asha", createNewChild: true });
  });

  it("turns off Add a new child for a family at the cap of 8, one being removed included, and keeps it off after child_unavailable", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    await toGoals({ signedIn: true });
    const eight = Array.from({ length: 8 }, (_, i) => ({
      id: `child-${i}`, firstName: `Kid${i}`, grade: 5, createdAt: `2026-0${i + 1}-02T12:00:00Z`, unavailable: i === 7,
    }));
    claims.push(() => json({ error: "choose_child", children: eight }, 409));
    await goalAnswers();
    const addNew = () => childRadio(8);
    expect(childChoices()[8].textContent?.trim()).toBe("Add a new child (your account is full)");
    expect(addNew().disabled).toBe(true);
    expect(childRadio(7).disabled).toBe(true);
    const message = "This child is being removed from your account. Choose another child or add a new one.";
    claims.push(() => json({ error: "child_unavailable", message }, 409));
    await act(async () => childRadio(2).click());
    await click("Continue →");
    expect(alertShown()).toBe(message);
    expect(childChoices()).toHaveLength(9);
    expect(childRadio(2).disabled).toBe(true);
    expect(addNew().disabled).toBe(true);
    expect(childChoices()[8].textContent?.trim()).toBe("Add a new child (your account is full)");
    await act(async () => childRadio(3).click());
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ existingChildId: "child-3" });
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it.each(["child_not_found", "child_unavailable"])("asks the parent to choose again after %s", async (error) => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    await toGoals({ signedIn: true });
    claims.push(() => json({ error: "choose_child", children: familyChildren }, 409));
    await goalAnswers();
    const message = error === "child_unavailable"
      ? "This child is being removed from your account. Choose another child or add a new one."
      : "We could not find that child in your account. Choose another child or add a new one.";
    const children = error === "child_unavailable" ? [{ ...familyChildren[0], unavailable: true }, familyChildren[1]] : [familyChildren[1]];
    claims.push(() => json({ error, message, children }, error === "child_unavailable" ? 409 : 404));
    await act(async () => childRadio(0).click());
    await click("Continue →");
    expect(alertShown()).toBe(message);
    expect(button("Continue →").disabled).toBe(true);
    expect(childRadio(0).disabled).toBe(error === "child_unavailable");
    expect(claimCalls()).toHaveLength(2);
    expect(nav.push).not.toHaveBeenCalled();
    await act(async () => childRadio(error === "child_unavailable" ? 1 : 0).click());
    await click("Continue →");
    expect(claimCalls().at(-1)?.body).toMatchObject({ existingChildId: "child-two" });
  });

  it("shows the signed-in address read-only and saves without asking for a code", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    expect(emailInput().readOnly).toBe(true);
    expect(emailInput().value).toBe("owner@family.ca");
    await toGoals({ signedIn: true });
    await goalAnswers();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(claimCalls().map((c) => c.body)).toEqual([{ ...profile, accountId: ID, accountEmail: "owner@family.ca", phone: "+16045550123" }]);
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it("asks for a required phone number directly under the parent email, with one hint and nothing else", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    const card = host.querySelector('[data-part="parent-details"]')!;
    const fields = [...card.querySelectorAll(".pv2-field")];
    expect(fields.map((f) => f.querySelector("label")?.textContent)).toEqual(["Parent email", "Phone number"]);
    expect(phoneInput().labels?.[0].textContent).toBe("Phone number");
    expect(phoneInput().required).toBe(true);
    expect(phoneInput().type).toBe("tel");
    expect(phoneInput().autocomplete).toBe("tel");
    expect(fields[1].querySelectorAll("p")).toHaveLength(1);
    expect(fields[1].querySelector("p")?.textContent).toBe("For updates about Asha's workbooks.");
    expect(phoneInput().getAttribute("aria-describedby")).toBe(fields[1].querySelector("p")!.id);
    expect(card.querySelector('input[type="checkbox"]')).toBeNull();
    expect(card.textContent).not.toMatch(/founder|text you|STOP|consent|mailing|support/i);
    expect(button("Continue →").disabled).toBe(false);
  });

  it("refuses an empty or invalid number before anything is sent, then accepts a Canadian or US number", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    const error = () => host.querySelector('[data-part="parent-details"] [role="alert"]')?.textContent;
    await click("Continue →");
    expect(error()).toBe("Enter a valid Canadian or US phone number.");
    expect(document.activeElement).toBe(phoneInput());
    expect(phoneInput().getAttribute("aria-invalid")).toBe("true");
    expect(phoneInput().getAttribute("aria-describedby")).toContain(host.querySelector('[role="alert"]')!.id);
    expect(auth.getSession).not.toHaveBeenCalled();
    expect(heading()).toBeUndefined();
    await typePhone("604 555");
    expect(error()).toBeUndefined();
    await click("Continue →");
    expect(error()).toBe("Enter a valid Canadian or US phone number.");
    await typePhone("+44 20 7946 0958");
    await click("Continue →");
    expect(error()).toBe("Enter a valid Canadian or US phone number.");
    expect(claimCalls()).toHaveLength(0);
    await typePhone("(604) 555-0123");
    await click("Continue →");
    expect(error()).toBeUndefined();
    expect(heading()).toBe("Where do you live?");
  });

  it("keeps the number for a retry and a changed session, and sends it only inside the claim", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    await typePhone("1-778-555-0188");
    await click("Continue →");
    await choose("BC");
    await click("Next →");
    claims.push(() => json({ error: "store_failed", message: "We could not save the report. Try again." }, 503));
    await goalAnswers();
    expect(alertShown()).toBe("We could not save the report. Try again.");
    await click("Try again →");
    expect(claimCalls().map((c) => (c.body as { phone?: string }).phone)).toEqual(["+17785550188", "+17785550188"]);
    expect(previewCalls()).toHaveLength(0);
  });

  it("restarts normal code sign-in when the session changes and saves with the newly verified account", async () => {
    await finishTest({ parentId: ID, email: "owner@family.ca" });
    await toGoals({ signedIn: true });
    claims.push(() => json({ error: "session_changed", message: "Sign in again to save this report." }, 409));
    await goalAnswers();
    expect(alertShown()).toBe("Sign in again to save this report.");
    expect(claimCalls()).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
    expect(emailInput().readOnly).toBe(false);
    await signIn();
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "parent@example.com", options: { shouldCreateUser: true } });
    expect(claimCalls().at(-1)?.body).toMatchObject({ ...profile, accountEmail: "parent@example.com" });
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
  });

  it("prevents duplicate claim requests and waits for an explicit retry after a timeout", async () => {
    await finishTest();
    await toGoals();
    claims.push(hang);
    const goalOption = button("Catch up to grade level");
    await act(async () => { goalOption.click(); goalOption.click(); });
    expect(claimCalls()).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(alertShown()).toBe(CLAIM_FAILED);
    expect(claimCalls()).toHaveLength(1);
    expect(host.querySelector(".report-v2-card")).toBeNull();
    await click("Try again →");
    expect(claimCalls().map((c) => c.body)).toEqual([{ ...profile, ...account }, { ...profile, ...account }]);
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  it("keeps a report claimed by another account closed", async () => {
    await finishTest();
    await toGoals();
    claims.push(() => json({ error: "already_claimed", message: "This report was saved to another account." }, 409));
    await goalAnswers();
    expect(alertShown()).toBe("This report was saved to another account.");
    expect(host.querySelector("article")).toBeNull();
    expect(claimCalls()).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("asks for the child's first name on a new device", async () => {
    window.history.replaceState(null, "", `/start/resume?attempt=${ID}&token=${TOKEN}`);
    await resume({ kind: "end", attemptId: ID, token: TOKEN, finished: FINISHED });
    expect(host.querySelector('[data-part="parent-details"] h2')?.textContent).toBe("Where should we send your child's placement report?");
    await signIn();
    expect(heading()).toBeUndefined();
    expect(button("Continue →").disabled).toBe(true);
    await type(host.querySelector<HTMLInputElement>('[data-part="parent-details"] input[type="text"]')!, " Kai ");
    await toGoals({ signedIn: true });
    expect(heading()).toBe("What is your main goal for Kai in math?");
    await goalAnswers();
    expect(previewCalls()).toHaveLength(0);
    expect(claimCalls()[0].body).toMatchObject({ firstName: "Kai" });
  });

  it("asks the region with Canada or the United States, and allows Next only with a province or state (P4)", async () => {
    await finishTest();
    await signIn();
    await typePhone();
    await click("Continue →");
    expect(eyebrow()).toBe("For parents · Question 1 of 2");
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
    expect(eyebrow()).toBe("For parents · Question 2 of 2");
  });

  it("asks only the main goal after the region, with the original options", async () => {
    await finishTest();
    await toGoals();
    expect(eyebrow()).toBe("For parents · Question 2 of 2");
    expect(heading()).toBe("What is your main goal for Asha in math?");
    expect([...host.querySelectorAll(".pv2-cards button")].map((b) => b.textContent)).toEqual(GOAL_QUESTIONS[0].options.map(goalOptionLabel));
    await click("← Back");
    expect(select().value).toBe("BC");
    await click("Next →");
    await click("Get ready for the next grade");
    expect(claimCalls()[0].body).toMatchObject({ goals: { goal: "next_grade" } });
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  // D11: a signed-in parent's own attempt already belongs to the child, so there is no card and no claim.
  it("offers a signed-in parent's own finished attempt only its report, with no email card and no claim", async () => {
    localStorage.setItem(localChildNameKey(ID), "Asha");
    await resume({ kind: "end", attemptId: ID, token: null, finished: FINISHED });
    expect(host.querySelector('[data-part="parent-details"]')).toBeNull();
    expect(host.querySelector('input[type="email"]')).toBeNull();
    const card = host.querySelector('[data-part="parent-report"]')!;
    expect(card.querySelector("h2")?.textContent).toBe("Asha's placement report is ready.");
    expect(card.querySelector("a")?.getAttribute("href")).toBe(`/account/report/${ID}`);
    expect(calls).toHaveLength(0);
  });

  // UNI-411: the report reads the saved child, so the End screen uses that name, even over one typed on this device before.
  it("names the saved child on a signed-in parent's own finished attempt, not a name typed on this device", async () => {
    localStorage.setItem(localChildNameKey(ID), "Ced");
    await resume({ kind: "end", attemptId: ID, token: null, finished: FINISHED, childName: "Alex" });
    expect(host.querySelector(".pv2-end-title")?.textContent).toBe("Great job, Alex. You did it!");
    expect(host.querySelector('[data-part="parent-report"] h2')?.textContent).toBe("Alex's placement report is ready.");
  });
});

describe("the save screen's child chooser (UNI-345)", () => {
  const child = (id: string, firstName: string, createdAt: string, unavailable = false) => ({ id, firstName, grade: 5, createdAt, unavailable });

  it("tells same-name, same-grade, same-day children apart by time, then by order added, never by id", () => {
    const labels = childChoiceLabels([
      child("child-a", "Kai", "2026-10-11T16:00:00Z"), child("child-b", " kai ", "2026-10-11T18:30:00Z"),
      child("child-c", "Kai", "2026-10-11T18:30:00Z"), child("child-d", "Leo", "2026-10-11T18:30:00Z"),
    ]);
    expect(labels[3]).toBe("Leo, Grade 5, added October 11, 2026");
    expect(new Set(labels).size).toBe(4);
    expect(labels[0]).toMatch(/^Kai, Grade 5, added October 11, 2026 at [^#]+$/);
    expect(labels[1]).toMatch(/^kai, Grade 5, added October 11, 2026 at .+ \(#1\)$/);
    expect(labels[2]).toMatch(/^Kai, Grade 5, added October 11, 2026 at .+ \(#2\)$/);
    expect(labels.join(" ")).not.toContain("child-");
  });

  it("preselects only one unambiguous available match, and Add a new child for an empty family", () => {
    const kai = child("kai", "Kai", "2026-09-01T12:00:00Z");
    expect(preselectedChild([kai, child("leo", "Leo", "2026-09-02T12:00:00Z")], " KAI ")).toBe("kai");
    expect(preselectedChild([kai, child("kai-2", "kai", "2026-09-03T12:00:00Z")], "Kai")).toBe("");
    expect(preselectedChild([{ ...kai, unavailable: true }], "Kai")).toBe("");
    // A same-name child queued for deletion still makes the name ambiguous: the parent chooses explicitly.
    expect(preselectedChild([{ ...kai, unavailable: true }, child("kai-2", " kai ", "2026-09-03T12:00:00Z")], "Kai")).toBe("");
    expect(preselectedChild([], "Kai")).toBe("new");
  });
});

describe("the launch funnel (UNI-332)", () => {
  const FUNNEL = new Set<string>(Object.values(PLACEMENT_FUNNEL_EVENTS));
  /** The funnel events sent, in order, with their props. */
  const funnel = () => tracked.mock.calls.filter(([event]) => FUNNEL.has(event)).map(([event, props]) => [event, props]);
  const emailInput = () => host.querySelector<HTMLInputElement>('input[type="email"]')!;
  const codeInput = () => host.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')!;
  const select = () => host.querySelector<HTMLSelectElement>("select")!;
  const choose = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(), value);
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });
  const answer = async () => {
    await press("5");
    await act(async () => submit().click());
  };

  /** No funnel event names the parent's email, the child's name or grade, the attempt or its token. */
  function expectNoPersonalData() {
    const sent = JSON.stringify(funnel());
    for (const secret of ["parent@example.com", "Parent@example.com", "Asha", "grade", ID, TOKEN, "BC", "British Columbia", "catch_up", "level"]) {
      expect(sent).not.toContain(secret);
    }
    for (const [, props] of funnel()) {
      expect(Object.keys(props ?? {}).every((key) => ["channel", "status", "count", "src"].includes(key))).toBe(true);
      expect(Object.values(props ?? {})).not.toContain(5);
    }
  }

  it.each([
    { phone: false, channel: "computer" },
    { phone: true, channel: "phone" },
  ])("sends each event once from Start to the saved report on a $channel", async ({ phone, channel }) => {
    await startTest({ phone });
    expect(funnel()).toEqual([["placement_test_started", { channel }]]);
    answers.push(() => json(done("early-sign", 20)));
    await answer();
    expect(host.querySelector(".pv2-end-title")).not.toBeNull();
    expect(funnel()).toEqual([
      ["placement_test_started", { channel }],
      ["placement_test_finished", { channel, status: "early-sign" }],
      ["placement_questions_asked", { channel, count: 20 }],
      ["placement_early_sign", { channel }],
    ]);
    await type(emailInput(), "Parent@example.com");
    await click(/Email me a code/);
    expect(funnel().at(-1)).toEqual(["placement_email_entered", { channel, src: "code" }]);
    // A second code, a wrong code and another address are still one email entered.
    await click(/Use a different email/);
    await type(emailInput(), "parent@example.com");
    await click(/Email me a code/);
    await type(codeInput(), "123456");
    await click(/^Sign in/);
    await typePhone();
    await click("Continue →");
    await choose("BC");
    await click("Next →");
    await click("Catch up to grade level");
    expect(nav.push).toHaveBeenCalledWith(`/account/report/${ID}?ready=1`);
    expect(funnel().map(([event]) => event)).toEqual([
      "placement_test_started", "placement_test_finished", "placement_questions_asked", "placement_early_sign", "placement_email_entered",
    ]);
    expectNoPersonalData();
  });

  it("sends no early sign for a placed or a Clear test", async () => {
    for (const status of ["placed", "clear"] as const) {
      tracked.mockReset();
      placementFunnel.reset();
      sessionStorage.clear();
      await act(async () => root.unmount());
      root = createRoot(host);
      server();
      await startTest();
      answers.push(() => json(done(status, 31)));
      await answer();
      expect(funnel().map(([event, props]) => [event, props])).toEqual([
        ["placement_test_started", { channel: "computer" }],
        ["placement_test_finished", { channel: "computer", status }],
        ["placement_questions_asked", { channel: "computer", count: 31 }],
      ]);
    }
  });

  it("sends nothing for an answer that does not finish the test, and nothing twice for a finish settled by a read", async () => {
    await startTest();
    await answer();
    expect(funnel().map(([event]) => event)).toEqual(["placement_test_started"]);
    // The last answer's reply is lost: one read finds the finished test.
    answers.push(() => offline());
    reads.push(done("placed", 2));
    await answer();
    expect(host.querySelector(".pv2-end-title")).not.toBeNull();
    expect(funnel().map(([event]) => event)).toEqual(["placement_test_started", "placement_test_finished", "placement_questions_asked"]);
  });

  it("sends finished once in a tab, even when the page opens the same test again", async () => {
    await startTest();
    answers.push(() => json(done("placed")));
    await answer();
    placementFunnel.reset();
    await act(async () => root.unmount());
    root = createRoot(host);
    await startTest();
    answers.push(() => json(done("placed")));
    await answer();
    expect(funnel().filter(([event]) => event === "placement_test_finished")).toHaveLength(1);
    expect(funnel().filter(([event]) => event === "placement_test_started")).toHaveLength(1);
  });

  it("sends no start and no finish for a test resumed mid-way", async () => {
    await resume({ kind: "test", attemptId: ID, token: TOKEN, view: asking(3) });
    await resume({ kind: "tab", attemptId: ID });
    expect(funnel()).toEqual([]);
  });

  /** The page reloads: a new page (its in-memory sends forgotten) in the same tab (its sessionStorage kept). */
  async function reload() {
    placementFunnel.reset();
    await act(async () => root.unmount());
    root = createRoot(host);
  }

  it.each([
    { status: "placed", events: ["placement_test_finished", "placement_questions_asked"] },
    { status: "early-sign", events: ["placement_test_finished", "placement_questions_asked", "placement_early_sign"] },
  ] as const)("sends a $status test's finish once when the page reloads after the server stored the last answer", async ({ status, events }) => {
    await startTest({ phone: true });
    // The last answer is stored, but its reply never reaches this page: the tab reloads first and reads the finished test.
    await reload();
    reads.push(done(status, 17));
    await resume({ kind: "tab", attemptId: ID }, true);
    expect(host.querySelector(".pv2-end-title")).not.toBeNull();
    expect(funnel()).toEqual([
      ["placement_test_started", { channel: "phone" }],
      ["placement_test_finished", { channel: "phone", status }],
      ["placement_questions_asked", { channel: "phone", count: 17 }],
      ...(status === "early-sign" ? [["placement_early_sign", { channel: "phone" }]] : []),
    ]);
    // Reloading the End screen again sends nothing more.
    await reload();
    reads.push(done(status, 17));
    await resume({ kind: "tab", attemptId: ID }, true);
    expect(funnel().slice(1).map(([event]) => event)).toEqual(events);
    expectNoPersonalData();
  });

  it.each([
    { status: "placed", token: null, events: ["placement_test_finished", "placement_questions_asked"] },
    { status: "early-sign", token: TOKEN, events: ["placement_test_finished", "placement_questions_asked", "placement_early_sign"] },
  ] as const)("sends a $status test's finish once when the server opens its End screen after a reload", async ({ status, token, events }) => {
    await resume({ kind: "end", attemptId: ID, token, finished: { status, answeredCount: 23 } });
    expect(host.querySelector(".pv2-end-title")).not.toBeNull();
    expect(funnel()).toEqual([
      ["placement_test_finished", { channel: "computer", status }],
      ["placement_questions_asked", { channel: "computer", count: 23 }],
      ...(status === "early-sign" ? [["placement_early_sign", { channel: "computer" }]] : []),
    ]);
    await reload();
    await resume({ kind: "end", attemptId: ID, token, finished: { status, answeredCount: 23 } });
    expect(funnel().map(([event]) => event)).toEqual(events);
    expectNoPersonalData();
  });

  it("sends nothing again when a test finished in this tab is reloaded at its End screen", async () => {
    await startTest();
    answers.push(() => json(done("early-sign", 20)));
    await answer();
    await reload();
    reads.push(done("early-sign", 20));
    await resume({ kind: "tab", attemptId: ID });
    await reload();
    await resume({ kind: "end", attemptId: ID, token: TOKEN, finished: { status: "early-sign", answeredCount: 20 } });
    expect(funnel().map(([event]) => event)).toEqual(["placement_test_started", "placement_test_finished", "placement_questions_asked", "placement_early_sign"]);
  });

  it("counts no email entered for a code request that failed, then once for the retry the server sent", async () => {
    await startTest();
    answers.push(() => json(done("placed")));
    await answer();
    const entered = () => funnel().filter(([event]) => event === "placement_email_entered");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    auth.signInWithOtp.mockResolvedValueOnce({ error: { status: 500, code: "unexpected_failure" } });
    await type(emailInput(), "parent@example.com");
    await click(/Email me a code/);
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(codeInput()).toBeNull();
    expect(entered()).toEqual([]);
    // A rate-limited request sent no code either.
    auth.signInWithOtp.mockResolvedValueOnce({ error: { status: 429, code: "over_email_send_rate_limit" } });
    await click(/Email me a code/);
    expect(entered()).toEqual([]);
    await click(/Use a different email/);
    await click(/Email me a code/);
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(3);
    expect(entered()).toEqual([["placement_email_entered", { channel: "computer", src: "code" }]]);
    expectNoPersonalData();
  });

  it("sends a signed-in parent's email entered once, with the account source", async () => {
    await render({ mode: "new", phone: true, account: { parentId: ID, email: "parent@example.com" } });
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
    await click("5");
    await click(/^Continue/);
    await click(/I understand/);
    await click("Continue →");
    answers.push(() => json(done("placed")));
    await answer();
    await typePhone();
    await click("Continue →");
    await click(/Back/);
    await click("Continue →");
    expect(funnel().filter(([event]) => event === "placement_email_entered")).toEqual([["placement_email_entered", { channel: "phone", src: "account" }]]);
    expectNoPersonalData();
  });

  it("sends no email entered for an address that cannot get a code", async () => {
    await startTest();
    answers.push(() => json(done("placed")));
    await answer();
    await type(emailInput(), "not-an-email");
    expect(button(/Email me a code/).disabled).toBe(true);
    expect(funnel().filter(([event]) => event === "placement_email_entered")).toEqual([]);
  });

  it("sends the report's flagged test once, with its status only, however often the page renders it", async () => {
    const flagged = (status: "gated" | "noted") => createElement(StrictMode, null, createElement(PlacementFlaggedOnce, { reportId: ID, status }));
    await act(async () => root.render(flagged("gated")));
    await act(async () => root.render(flagged("gated")));
    await act(async () => root.render(flagged("noted")));
    expect(funnel()).toEqual([["placement_test_flagged", { status: "gated" }]]);
    expect(host.querySelector("span[hidden]")?.textContent).toBe("");
  });

  it("sends once under StrictMode's double render", async () => {
    await act(async () => root.render(createElement(StrictMode, null, createElement(PlacementTestV2, { mode: "new", phone: false }))));
    await type(host.querySelector<HTMLInputElement>("#pv2-child-name")!, "Asha");
    await click("5");
    await click(/^Continue/);
    await click(/I understand/);
    await click("Continue →");
    answers.push(() => json(done("early-sign")));
    await answer();
    expect(funnel().map(([event]) => event)).toEqual(["placement_test_started", "placement_test_finished", "placement_questions_asked", "placement_early_sign"]);
  });
});
