import { discriminantAnswer } from "./workbook-v2/discriminant";
import sharp from "sharp";
import { zoomScanAnswerReach } from "@/lib/scan-photo-image";
import { setProductObserver, type ProductEvent } from "@/lib/product-monitoring";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expectedItems, firstObservation, itemKey, markingEvent, observationProblem, PHOTO_ISSUES, type Observation } from "@/lib/scan-observation";
import { initialMarkingObservation, markingAiTimeout, MARKING_AI_TIMEOUT_MS, MARKING_MAX_DEFERRALS, MARKING_MAX_DISPATCHES, MARKING_MAX_TRANSPORT_DISPATCHES, MARKING_RETRY_WAIT_CAP_MS, MARKING_RETRY_WAIT_MS, type MarkingFailure, MARKING_MIN_AI_MS, TWO_WAYS_METHOD_MARKS, waitsForTeam, effectiveMarkingEvents, effectiveSkillMarks, markingOriginalKey, markingPageView, markingRequest, MARKING_CAP_MICROS, MARKING_ESCALATION_CAP_MICROS, MARKING_MODEL, MARKING_PROMPT_VERSION, MARKING_V2_PROMPT_VERSION, MARKING_ESCALATION_MODEL, MARKING_ESCALATION_PROMPT_VERSION, type MarkingEscalation, readMarkingOutput, runScanMarking, validMarkingOutput, unfinishedPage, unsureItems, mergeSecondLook, type EffectiveMark, type MarkingClientFactory, type MarkingFrame, type MarkingJob, type MarkingRunOptions, type MarkingRef, type MarkingStore, markingSecondLookRequest } from "@/lib/scan-marking";
import type { AiJsonRequest } from "@/lib/ai-client";
import type { Database } from "@/lib/database";
import { formatInZone, localDay } from "@/lib/family-time";
import { markingAiClient, markingEscalationClient } from "@/lib/scan-marking-ai";
import { markingFailure } from "@/lib/scan-marking-failure";
import { checkQuestionPackage, workedSteps, type NumberValue, type Operation, type QuestionPackage } from "@/lib/question-package";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { memoryChildProfiles } from "@/lib/child-profile-memory";
import { rebuildChildProfile } from "@/lib/child-profile";
import type { LearningEvent, NewLearningEvent } from "@/lib/learning-events";
import { BC_SKILL_MAP } from "@/lib/assessment";
import { skillStates } from "@/lib/assessment/skill-state";
import { cropPlan } from "@/lib/scan-calibration";
import { timeLogFields, type TimeLogReading } from "@/lib/scan-marking-time-log";
import { divisionAnswer, productAnswer } from "@/lib/workbook-v2/shapes/whole-arithmetic";
import { lineGraphOf } from "@/lib/workbook-v2/line-graph";
import { v2MarkedParts } from "@/lib/scan-marking-v2";
import { blankPage, drawGridStroke, drawLineGrid } from "@/lib/scan-synthetic";
import { V2_SCAN_LAYOUT_VERSION, type AnswerPart } from "@/lib/workbook-v2/contract";
import type { PagePrintContract } from "@/lib/workbook-print-contract";

const P = "11111111-1111-4111-8111-111111111111", C = "22222222-2222-4222-8222-222222222222", W = "33333333-3333-4333-8333-333333333333";
const STEP = { unit: "U1", skill: "add-within-20", step: 2 };
const STANDARD = BC_SKILL_MAP.standards.find((s) => s.code === "2.4")!;
function frame(photo = "photo-a", answers = [0, 12, 9]): MarkingFrame {
  return { parentId: P, childId: C, photo, workbookId: W, printedRevision: "immutable-print", pageId: "page", pageNumber: 3, ready: true,
    questions: answers.map((answer, n) => ({ number: n + 1, package: { id: `private-item-${n}`, ref: { source: "workbook", workbookId: W, page: 3, question: n + 1 }, text: "SECRET EXAMPLE AND ANSWER KEY", item: { format: "write-number", scorable: true, parentChecked: false, checks: [], error: null, regions: [{ id: "private-region", kind: "box", label: null, answer: { type: "number", value: answer } }] }, answer: null, operation: null, steps: [], wrongAnswers: [], skill: { standard: STANDARD.code, skills: [STANDARD.skills[0].id] } } as unknown as QuestionPackage,
      regions: [{ id: "private-region", kind: "box", box: { x: 10, y: 30 + n * 40, width: 20, height: 30 } }],
      teaching: { version: 1, curriculum: { key: "bc", version: "frozen-v1" }, part: "practice", slot: `1.${n}`, practiceType: "now-you", extra: false, track: "A", plannedStep: STEP, itemStep: STEP, reviewSteps: [], eligibility: { format: "write-number", scorable: true, parentChecked: false, mastery: true, reason: null } },
    })) };
}
const output = (texts: (string | null)[]) => ({ readings: texts.map((text, n) => ({ item: `i${n + 1}`, region: `r${n + 1}`, text, state: text === "" ? "blank" : text === null ? "uncertain" : "written" })) });
function tickFrame(photo = "tick-photo"): MarkingFrame {
  const f = frame(photo, [66]), q = f.questions[0];
  const operation: Operation = { kind: "add", operands: [27, 39] };
  const easier: Operation = { kind: "add", operands: [18, 5] };
  q.package = {
    ...q.package!, text: "27 + 39 = ?", templateId: null, operation, answer: { value: { type: "number", value: 66 }, accepted: [], unit: null },
    steps: workedSteps(operation), level: 10, difficulty: 2,
    wrongAnswers: [{ value: { type: "number", value: 56 }, cause: "O3", description: "Forgets the carry", step: "tens" }],
    easierExample: { text: "18 + 5 = ?", operation: easier, steps: workedSteps(easier), answer: { type: "number", value: 23 } },
    item: { format: "tick-and-number", scorable: true, parentChecked: false, error: null,
      regions: [
        { id: "operation", kind: "choice", mark: "tick", label: "Tick the operation", choices: ["+", "−", "×", "÷"], answer: "+" },
        { id: "answer", kind: "box", label: "Write the answer", answer: { type: "number", value: 66 } },
        { id: "work", kind: "work", label: "Show your work" },
      ], checks: [{ kind: "operation-sign", region: "operation" }, { kind: "operation", region: "answer" }],
    },
  };
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  q.regions = [{ id: "operation", kind: "choice", box: { x: 10, y: 30, width: 200, height: 30 } },
    { id: "answer", kind: "box", box: { x: 220, y: 30, width: 80, height: 30 } },
    { id: "work", kind: "work", box: { x: 10, y: 65, width: 290, height: 50 } }];
  q.teaching!.eligibility.format = "tick-and-number";
  return f;
}
const tickOutput = (choice: string | null, number: string | null) => ({ readings: [
  { item: "i1", region: "r1", text: choice, state: choice === "" ? "blank" : choice === null ? "uncertain" : "written" },
  { item: "i1", region: "r1-2", text: number, state: number === "" ? "blank" : number === null ? "uncertain" : "written" },
] });
function circleFrame(): MarkingFrame {
  const f = tickFrame("circle-photo"), q = f.questions[0];
  q.package = { ...q.package!, operation: null, answer: null, steps: [], wrongAnswers: [], easierExample: null,
    text: "Is 27 + 39 = 66 true or false?", item: { format: "circle", scorable: true, parentChecked: false, error: null,
      regions: [{ id: "pick", kind: "choice", mark: "circle", label: null, choices: ["true", "false"], answer: "true" }],
      checks: [{ kind: "yes-no", region: "pick", yes: "true", no: "false", statement: { kind: "equation", equation: {
        left: { type: "number", value: 27 }, op: "+", right: { type: "number", value: 39 }, result: { type: "number", value: 66 },
      } } }],
    },
  };
  q.regions = [{ id: "pick", kind: "choice", box: { x: 10, y: 30, width: 200, height: 30 } }];
  q.teaching!.eligibility.format = "circle";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
function showWorkFrame(): MarkingFrame {
  const f = tickFrame("show-work-photo"), q = f.questions[0];
  q.package!.item = { format: "show-work", scorable: true, parentChecked: false, error: null,
    regions: [{ id: "answer", kind: "box", label: null, answer: { type: "number", value: 66 } }, { id: "work", kind: "work", label: "Show your work" }],
    checks: [{ kind: "operation", region: "answer" }],
  };
  q.regions = q.regions!.filter(r => r.id !== "operation");
  q.teaching!.eligibility.format = "show-work";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
function twoWaysFrame(): MarkingFrame {
  const f = showWorkFrame(), q = f.questions[0];
  q.package!.item!.format = "two-ways";
  q.package!.item!.regions = [
    { id: "method-1", kind: "work", label: "First method" },
    { id: "method-2", kind: "work", label: "Second method" },
    q.package!.item!.regions[0],
  ];
  q.regions = [
    { id: "method-1", kind: "work", box: { x: 10, y: 20, width: 140, height: 80 } },
    { id: "method-2", kind: "work", box: { x: 160, y: 20, width: 140, height: 80 } },
    { id: "answer", kind: "box", box: { x: 220, y: 110, width: 80, height: 30 } },
  ];
  q.teaching!.eligibility.format = "two-ways";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
function wordsFrame(): MarkingFrame {
  const f = circleFrame(), q = f.questions[0];
  q.package!.text = "Write addition when 27 is less than 39. Otherwise write subtraction.";
  q.package!.item = { format: "write-words", scorable: true, parentChecked: false, error: null,
    regions: [{ id: "words", kind: "box", label: null, answer: { type: "text", value: "addition" } }],
    checks: [{ kind: "template", region: "words", source: { answer: "'addition' if a < b else 'subtraction'", check: null, derived: [], values: null,
      slots: [{ name: "a", value: { int: "27" }, domain: { min: 1, max: 100 } }, { name: "b", value: { int: "39" }, domain: { min: 1, max: 100 } }] } }],
  };
  q.regions = [{ id: "words", kind: "box", box: { x: 10, y: 30, width: 200, height: 30 } }];
  q.teaching!.eligibility.format = "write-words";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
function numericFrame(value: NumberValue, expression: string): MarkingFrame {
  const f = wordsFrame(), q = f.questions[0];
  q.package!.text = "Write the answer.";
  q.package!.item!.format = "write-number";
  q.package!.item!.regions = [{ id: "answer", kind: "box", label: null, answer: value }];
  q.package!.item!.checks = [{ kind: "template", region: "answer", source: { answer: expression, check: null, derived: [], slots: [], values: null } }];
  q.regions = [{ id: "answer", kind: "box", box: { x: 10, y: 30, width: 200, height: 40 } }];
  q.teaching!.eligibility.format = "write-number";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
function spotFrame(): MarkingFrame {
  const f = tickFrame("spot-photo"), q = f.questions[0];
  q.package!.text = "Someone wrote 27 + 39 = 56. Is it right? Fix it.";
  q.package!.item = { format: "spot-the-error", scorable: true, parentChecked: false, error: { answer: { type: "number", value: 56 }, step: "tens" },
    regions: [
      { id: "right", kind: "choice", mark: "tick", label: "Is it right?", choices: ["Yes", "No"], answer: "No" },
      { id: "fix", kind: "box", label: "Fix it", answer: { type: "number", value: 66 } },
    ], checks: [{ kind: "yes-no", region: "right", yes: "Yes", no: "No", statement: { kind: "shown-answer" } }, { kind: "operation", region: "fix" }],
  };
  q.regions = q.regions!.filter(r => r.kind !== "work").map(r => ({ ...r, id: r.kind === "choice" ? "right" : "fix" }));
  q.teaching!.eligibility.format = "spot-the-error";
  expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
  return f;
}
const deferred = <T>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
it("shows page results in printed question order without changing the canonical input order", () => {
  const expected = expectedItems(frame());
  const marks: EffectiveMark[] = [2, 0, 1].map((n) => ({ expected: expected[n], observation: firstObservation(expected[n], null), originalEvent: null, eventId: null, at: "2026-11-05T12:00:00Z", model: null, prompt: null }));
  const view = markingPageView(marks);
  expect(view.items.map((i) => i.number)).toEqual([1, 2, 3]);
  expect(view.completion.items.map((i) => i.number)).toEqual([1, 2, 3]);
  expect(marks.map((m) => m.expected.number)).toEqual([3, 1, 2]);
});
/** Atomic fake. SQL tests separately exercise the real database admission and version predicates. */
class Store implements MarkingStore {
  frames = new Map<string, MarkingFrame>();
  items = new Map<string, EffectiveMark>();
  jobs = new Map<string, MarkingJob & { until: number; dispatches: number; done: boolean; deferrals?: number }>();
  terminal = new Set<string>(); frozen = false; deleted = false;
  clock = Date.parse("2026-11-05T12:00:00Z");
  prices = new Map([[MARKING_MODEL, 10_000], ["comparison-model", 10_000]]);
  spend = new Map<string, { period: string; reserved: number; charged: number | null; photo?: string; clean?: MarkingFailure["kind"] }>();
  pauses: string[] = [];
  events: LearningEvent[] = [];
  owners = new Map<string, string>();
  pendingReceipts = new Map<string, { photo: string; version: number }>();
  teamEvents: { evidence: { kind: "scan"; id: string } }[] = [];
  progressResolutions: { photo: string; item: string }[] = [];
  imageReads = 0;
  constructor(...frames: MarkingFrame[]) { for (const f of frames) this.frames.set(f.photo, f); }
  async frame(ref: MarkingRef) { return this.deleted ? null : this.frames.get(ref.photo) ?? null; }
  live(ref: MarkingRef, token: string) { const j = this.jobs.get(ref.photo); return !this.frozen && !this.deleted && !this.terminal.has(ref.photo) && j?.token === token && j.until > this.clock; }
  async claim(ref: MarkingRef, token: string, f: MarkingFrame): ReturnType<MarkingStore["claim"]> {
    if (ref.parent !== f.parentId || this.terminal.has(ref.photo) || this.frozen || this.deleted) return "terminal" as const;
    if ([...this.jobs.values()].some((j) => !j.done && j.until > this.clock)) return "busy" as const;
    for (const e of expectedItems(f)) if (!this.items.has(itemKey(e.identity))) this.items.set(itemKey(e.identity), { expected: e, observation: initialMarkingObservation(f, e), originalEvent: null, eventId: null, at: new Date(this.clock).toISOString(), model: null, prompt: null });
    for (const e of expectedItems(f)) {
      const key = itemKey(e.identity), item = this.items.get(key)!;
      if (item.observation.state === "pending") this.owners.set(key, ref.photo);
    }
    const old = this.jobs.get(ref.photo);
    const j = { token, items: structuredClone([...this.items.values()]), extraction: old?.extraction ?? null, until: this.clock + 180_000, dispatches: old?.dispatches ?? 0, deferrals: old?.deferrals ?? 0, done: false };
    this.jobs.set(ref.photo, j); return j;
  }
  async image(): Promise<Uint8Array> { this.imageReads++; return new Uint8Array([1, 2, 3]); }
  roles: { model: string; role?: string }[] = [];
  creditRetryAt = 0;
  async admit(ref: MarkingRef, token: string, model: string, role?: "escalation") {
    this.roles.push({ model, ...(role ? { role } : {}) });
    if (!this.live(ref, token)) return "terminal" as const;
    const j = this.jobs.get(ref.photo)!;
    // The SQL rule (#868): only a clean 429 the store confirmed does not use up one of the two dispatches; five in all.
    const attempts = [...this.spend.values()].filter(x => x.photo === ref.photo);
    const credit = attempts.filter(x => x.clean === "credit-limit").length;
    const rateLimited = attempts.filter(x => x.clean === "rate-limit").length;
    if (j.dispatches - credit - rateLimited >= MARKING_MAX_DISPATCHES || j.dispatches - credit >= MARKING_MAX_TRANSPORT_DISPATCHES) return "attempts" as const;
    if (this.clock < this.creditRetryAt) return "budget" as const;
    const maximum = this.prices.get(model); if (!maximum) return "price-unverified" as const;
    const period = new Date(this.clock).toISOString().slice(0, 7);
    const held = [...this.spend.values()].filter((s) => s.period === period).reduce((sum, s) => sum + (s.charged ?? s.reserved), 0);
    if (held + maximum > MARKING_CAP_MICROS) return "budget" as const;
    // The SQL rule (#958 review): a second look only while the month stays within half the cap.
    if (role === "escalation" && held + maximum > MARKING_ESCALATION_CAP_MICROS) return "budget" as const;
    const dispatch = `d${this.spend.size}`; this.spend.set(dispatch, { period, reserved: maximum, charged: null, photo: ref.photo }); j.dispatches++; return { dispatch };
  }
  /** The store's own check (the SQL rule): clean only for a 429 body it accepts; `refuseClean` plays a store that disagrees. */
  refuseClean = false; settles: string[] = [];
  settleFails = new Set<string>();
  async settle(id: string, cost: number | null, failure: MarkingFailure | null = null) {
    this.settles.push(id);
    if (this.settleFails.has(id)) throw new Error("settle failed");
    const s = this.spend.get(id)!;
    if (cost !== null) { if (cost <= s.reserved && s.charged === null) s.charged = cost; return false; }
    if (s.clean) return true;
    if (!failure || this.refuseClean || s.charged !== null || !markingFailure(failure.evidence.status, failure.evidence.body, new Headers())) return false;
    s.clean = failure.kind; s.charged = 0;
    if (failure.kind === "credit-limit") this.creditRetryAt = Math.max(this.creditRetryAt, this.clock + (failure.retryAfterMs ?? 0));
    return true;
  }
  /** `deferAnswer`: plays a store whose defer answers something unexpected (it throws, as the real store does). */
  deferAnswer: "throw" | null = null;
  async defer(ref: MarkingRef, token: string) {
    if (this.deferAnswer === "throw") throw new Error("marking_defer");
    if (!this.live(ref, token)) return "terminal" as const;
    const job = this.jobs.get(ref.photo)!;
    // The SQL rule: a deferral is spent only when the job's latest dispatch is a clean 429 the store recorded.
    const latest = [...this.spend.values()].filter((x) => x.photo === ref.photo).at(-1);
    if (latest?.clean !== "rate-limit") { await this.pause(ref, token, "pending"); return "pending" as const; }
    if ((job.deferrals ?? 0) >= MARKING_MAX_DEFERRALS) { await this.pause(ref, token, "attempts"); return "attempts" as const; }
    job.deferrals = (job.deferrals ?? 0) + 1; job.until = 0; return "pending" as const;
  }
  escalations: (MarkingEscalation | null | undefined)[] = [];
  async extract(ref: MarkingRef, token: string, o: Observation[], model: string, escalation?: MarkingEscalation | null) { this.escalations.push(escalation); if (!this.live(ref, token)) return false; this.jobs.get(ref.photo)!.extraction = structuredClone(o); for (const m of this.items.values()) m.model = model; return true; }
  async apply(ref: MarkingRef, token: string, observations: Observation[], events: NewLearningEvent[], at: string) {
    if (!this.live(ref, token)) return false;
    for (const o of observations) {
      const key = itemKey(o.identity), m = this.items.get(key)!, version = this.jobs.get(ref.photo)!.items.find((i) => itemKey(i.expected.identity) === key)?.observation.resultVersion;
      if (m.observation.state !== "pending" || m.observation.resultVersion !== version) continue;
      m.observation = { ...structuredClone(o), resultVersion: version + 1 }; m.at = at;
      m.originalEvent ??= events.find((e) => e.key === markingOriginalKey(m.expected)) ?? null;
    } return true;
  }
  async pause(ref: MarkingRef, token: string, status: import("./scan-marking").MarkingStatus) {
    this.pauses.push(status);
    if (!this.live(ref, token)) return;
    const job = this.jobs.get(ref.photo)!;
    if (status === "attempts") {
      for (const m of this.items.values()) {
        const o = m.observation;
        const key = itemKey(m.expected.identity), frame = this.frames.get(ref.photo)!;
        const unread = o.certainty === "not-read" || (o.certainty === "uncertain" && o.issue === "read-failed" && o.readAnswerText === null && o.regions.length === 0);
        if (this.owners.get(key) === ref.photo && m.expected.identity.pageId === frame.pageId && m.expected.identity.workbookId === frame.workbookId
          && m.expected.identity.printedRevision === frame.printedRevision && o.result === null && o.state === "pending" && m.model === null && unread) {
          m.observation = { ...o, evidence: { photoRevision: ref.photo }, certainty: "uncertain", issue: "read-failed", resultVersion: o.resultVersion + 1 };
          this.owners.delete(key);
        }
      }
      job.done = true;
    }
    // The SQL rule: an unfinished page ends its job and lets go of its items, unmarked.
    if (status === "unfinished") { job.done = true; for (const [key, owner] of this.owners) if (owner === ref.photo) this.owners.delete(key); }
    job.until = 0;
  }
  async finish(ref: MarkingRef, token: string) { if (!this.live(ref, token)) return false; this.jobs.get(ref.photo)!.done = true; return true; }
  async publish() { let published = 0; if (this.frozen || this.deleted) return published; for (const m of this.items.values()) if (m.originalEvent && !m.eventId) { m.eventId = `event-${this.events.length}`; this.events.push({ ...m.originalEvent, id: m.eventId }); published++; } return published; }
  async effective(parent: string, child: string) { return this.deleted || parent !== P || child !== C ? [] : structuredClone([...this.items.values()]); }
  teamQueue() { return [...this.items.values()].filter(waitsForTeam); }
  teamMark(key: string, version: number, result: "right" | "wrong" | "blank") {
    const m = this.items.get(key);
    if (!m || !waitsForTeam(m) || m.observation.resultVersion !== version) return false;
    const photo = m.observation.evidence?.photoRevision ?? this.owners.get(key);
    const previousOwner = this.owners.get(key) ?? m.observation.evidence?.photoRevision;
    if (!photo) return false;
    m.observation = { ...m.observation, state: "parent-checked", method: "parent", actor: "admin", result, resultVersion: version + 1 };
    this.owners.delete(key);
    this.teamEvents.push({ evidence: { kind: "scan", id: photo } });
    const pending = this.pendingReceipts.get(key);
    if (pending && pending.photo === previousOwner && pending.photo === m.observation.evidence?.photoRevision && pending.version <= version)
      this.progressResolutions.push({ photo: pending.photo, item: key });
    return true;
  }
}
function client(answer: unknown | (() => Promise<unknown>), requests: AiJsonRequest[] = [], cost: number | null = null, model = MARKING_MODEL): MarkingClientFactory {
  return (before) => ({ client: { model, async json(r) { await before(); requests.push(r); return typeof answer === "function" ? answer() : answer; } }, costMicros: () => cost });
}
const run = (s: Store, photo: string, ai: MarkingClientFactory, token = photo) => runScanMarking(s, { parent: P, photo }, token, ai, () => new Date(s.clock).toISOString());

const FROZEN_PROMPT_SHA256 = "8255096cae3c6db451fb27134377019d794f30d2e87ade4607305bb74829f9da";
const FROZEN_CONTENT_SHA256 = "803ea308db4014ebdb55c9c685cb27ca84b4ce050edd81be7ccb0ef13553fb52";
const GOOD_ONE = "27 + 30 = 57\n57 + 9 = 66", GOOD_TWO = "39 + 30 = 69\n69 - 3 = 66";
type Verdict = "solves" | "does-not-solve" | "unsure" | null;
const reading = (region: string, text: string | null, issue: string | null = null, verdict: Verdict = null) => ({ item: "i1", region, text, state: text === "" ? "blank" : text === null ? "uncertain" : "written", issue, verdict, reason: verdict ? "made-up model reason" : null });
const twoWaysOutput = (one: string | null, two: string | null, answer: string | null, issue: string | null = null, verdicts: readonly [Verdict, Verdict] = ["solves", "solves"]) => ({ readings: [
  reading("r1", one, one === null ? issue ?? "blurry" : null, one ? verdicts[0] : null), reading("r1-2", two, two === null ? issue ?? "blurry" : null, two ? verdicts[1] : null), reading("r1-3", answer, answer === null ? issue ?? "blurry" : null)] });
const twoWaysMark = (f: MarkingFrame, o: Observation): EffectiveMark => ({ expected: expectedItems(f)[0], observation: o, originalEvent: null, eventId: null, at: "2026-11-07T12:00:00Z", model: null, prompt: null });
/** The reviewer's question: 36 + 47 = ?, answer 83. */
function sumFrame(text = "36 + 47 = ?", operation: Operation = { kind: "add", operands: [36, 47] }, answer = 83): MarkingFrame {
  const f = twoWaysFrame(), q = f.questions[0], pkg = q.package!;
  pkg.text = text; pkg.operation = operation; pkg.answer = { value: { type: "number", value: answer }, accepted: [], unit: null }; pkg.steps = workedSteps(operation);
  pkg.wrongAnswers = [{ value: { type: "number", value: answer + 10 }, cause: "O3", description: "Made-up slip", step: (pkg.steps[0] as unknown as { id: string }).id }];
  const easy: Record<string, [Operation, number]> = { add: [{ kind: "add", operands: [18, 5] }, 23], subtract: [{ kind: "subtract", operands: [9, 4] }, 5], multiply: [{ kind: "multiply", operands: [2, 3] }, 6], divide: [{ kind: "divide", operands: [6, 3] }, 2] };
  const [easier, easierAnswer] = easy[operation.kind];
  pkg.easierExample = { text: "Made-up easier question", operation: easier, steps: workedSteps(easier), answer: { type: "number", value: easierAnswer } };
  const box = pkg.item!.regions.find(r => r.kind === "box")!; if (box.kind === "box") box.answer = { type: "number", value: answer };
  const check = checkQuestionPackage(pkg);
  expect(check.ok ? "" : JSON.stringify(check)).toBe("");
  return f;
}
const markSum = (one: string, two: string, verdicts: readonly [Verdict, Verdict] = ["solves", "solves"], answer = "83", f = sumFrame()) => {
  const o = readMarkingOutput(f, twoWaysOutput(one, two, answer, null, verdicts))[0];
  expect(observationProblem(o)).toBeNull();
  return { o, label: markingPageView([twoWaysMark(f, o)]).items[0].label };
};

describe("#726: the model call fits the caller's deadline", () => {
  it("caps the timeout at 120 s and refuses one shorter than 20 s", () => {
    expect(markingAiTimeout(null)).toBe(MARKING_AI_TIMEOUT_MS);
    expect(markingAiTimeout(500_000)).toBe(120_000);
    expect(markingAiTimeout(45_500.7)).toBe(45_500);
    expect(markingAiTimeout(MARKING_MIN_AI_MS)).toBe(20_000);
    expect(markingAiTimeout(MARKING_MIN_AI_MS - 1)).toBeNull();
    expect(markingAiTimeout(-5_000)).toBeNull();
  });

  it("with too little time left makes no call and no charge, and a later run with time marks the photo", async () => {
    const f = frame(), s = new Store(f), requests: AiJsonRequest[] = [];
    let left = MARKING_MIN_AI_MS - 1;
    const timed = (token: string) => runScanMarking(s, { parent: P, photo: f.photo }, token, client(output(["0", "12", "9"]), requests), () => new Date(s.clock).toISOString(), { aiTimeLeftMs: () => left });
    expect(await timed("short")).toBe("pending");
    expect(requests).toHaveLength(0);
    expect(s.spend.size).toBe(0);
    left = 60_000;
    expect(await timed("later")).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(s.spend.size).toBe(1);
  });

  it("pauses without reserving spend when first-read crops consume the remaining time", async () => {
    const f = { ...frame(), contentBounds: { x: 0, y: 0, width: 400, height: 300 } };
    let left = MARKING_MIN_AI_MS + 1;
    const s = Object.assign(new Store(f), { cropReach: async () => { left -= 2; return null; } });
    const requests: AiJsonRequest[] = [];
    const result = await runScanMarking(s, { parent: P, photo: f.photo }, "short", client(output(["0", "12", "9"]), requests), () => new Date(s.clock).toISOString(), { aiTimeLeftMs: () => left });
    expect(result).toBe("pending");
    expect(requests).toHaveLength(0);
    expect(s.spend.size).toBe(0);
  });

});

/** One scripted transport attempt: a clean 429 the transport classified, any other failure (unknown), or an answer. */
type Step = { failure: MarkingFailure } | { unknown: true } | { answer: unknown; cost?: number };
/** Behaves like the real adapter: admission before each attempt, one retry of a retryable failure, cost and failure per attempt. */
function scripted(steps: Step[], requests: AiJsonRequest[] = []): MarkingClientFactory {
  return (before) => {
    let cost: number | null = null, failure: MarkingFailure | null = null;
    return { costMicros: () => cost, failure: () => failure, client: { model: MARKING_MODEL, async json(r) {
      for (let attempt = 0; ; attempt++) {
        await before(); cost = null; failure = null;
        const step = steps.shift()!; requests.push(r);
        if ("answer" in step) { cost = step.cost ?? null; return step.answer; }
        if ("failure" in step) failure = step.failure;
        if (attempt >= 1) throw new Error("OpenRouter failed");
      }
    } } };
  };
}
const rateLimit = (retryAfterMs: number | null = null): MarkingFailure => ({ kind: "rate-limit", retryAfterMs, evidence: { status: 429, body: '{"error":{"code":429,"message":"Rate limit exceeded"}}' } });

const inFlightCreditError = {
  error: {
    code: 402, message: "Request exceeds available in-flight credits",
    metadata: { limit_source: "openrouter_in_flight_budget", reason: "in_flight_budget_exhausted", headers: { "Retry-After": "150" } },
  },
};

describe("OpenRouter credit backoff", () => {
  it("only recognizes a 402 with known credit refusal metadata and no generation evidence", () => {
    const read = (envelope: unknown) => markingFailure(402, JSON.stringify(envelope), new Headers());
    expect(read(inFlightCreditError)).toMatchObject({ kind: "credit-limit", retryAfterMs: 150_000 });
    expect(read({ ...inFlightCreditError, usage: { cost: 0 } })).toBeNull();
    expect(read({ error: { code: 402, message: "provider refused" } })).toBeNull();
    expect(read({ error: { code: 402, message: "key limit", metadata: { limit_source: "openrouter_key_limit" } } }))
      .toMatchObject({ kind: "credit-limit", retryAfterMs: 3_600_000 });
  });

  it("pauses instead of using either attempt limit and reads the page after credit recovers", async () => {
    const f = frame(), store = new Store(f);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(inFlightCreditError, { status: 402 }));
    const ai = markingAiClient({ SCAN_MARKING_OPENROUTER_API_KEY: "synthetic" }, fetch);
    const backoff = vi.fn(), wait = vi.fn(async () => {});
    const run = (token: string, transport = ai) => runScanMarking(store, { parent: P, photo: f.photo }, token, transport,
      () => new Date(store.clock).toISOString(), { onRateLimit: backoff, sleep: wait });
    for (let n = 0; n <= MARKING_MAX_TRANSPORT_DISPATCHES; n++) {
      expect(await run(`credit-${n}`)).toBe("pending");
      expect(store.teamQueue()).toHaveLength(0);
      store.clock += 150_001;
    }
    expect(fetch).toHaveBeenCalledTimes(MARKING_MAX_TRANSPORT_DISPATCHES + 1);
    expect(backoff).toHaveBeenLastCalledWith(150_000);
    expect(wait).not.toHaveBeenCalled();
    expect(store.jobs.get(f.photo)).toMatchObject({ deferrals: 0, done: false });
    expect([...store.spend.values()].every(d => d.charged === 0)).toBe(true);
    expect(await run("after-credit", client(output(["0", "12", "9"])))).toBe("finished");
    expect([...store.items.values()].map(m => m.observation.result)).toEqual(["right", "right", "right"]);
  });
});

describe("#868: a clean 429 waits, frees its hold and defers the photo; every other failure counts", () => {
  function timedRun(s: Store, photo: string, ai: MarkingClientFactory, token: string, waits: number[] = [], extra: Partial<MarkingRunOptions> = {}) {
    return runScanMarking(s, { parent: P, photo }, token, ai, () => new Date(s.clock).toISOString(),
      { clockMs: () => s.clock, sleep: async (ms) => { waits.push(ms); s.clock += ms; }, ...extra });
  }
  const answer = { answer: output(["0", "12", "9"]), cost: 2_000 };

  it("logs a clean main-read deferral after the store confirms it", async () => {
    const observer = vi.fn(); setProductObserver(observer);
    const s = new Store(frame());
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }]), "a")).toBe("pending");
    expect(s.jobs.get("photo-a")!.deferrals).toBe(1);
    expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.marking_deferred", attributes: { status: "pending" } });
  });

  it("waits the Retry-After of a 429, retries, and frees the 429's hold", async () => {
    const s = new Store(frame()), waits: number[] = [], requests: AiJsonRequest[] = [];
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(3_000) }, answer], requests), "a", waits)).toBe("finished");
    expect(waits).toEqual([3_000]);
    expect(requests).toHaveLength(2);
    expect([...s.spend.values()].map((x) => x.charged)).toEqual([0, 2_000]);
  });

  it("waits a short default when a 429 names no time", async () => {
    const s = new Store(frame()), waits: number[] = [];
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit() }, answer]), "a", waits)).toBe("finished");
    expect(waits).toEqual([MARKING_RETRY_WAIT_MS]);
  });

  it("does not retry now when the wait is over the cap or would not leave time for the call, and defers the photo", async () => {
    for (const [retryAfter, left] of [[MARKING_RETRY_WAIT_CAP_MS + 1, 120_000], [5_000, MARKING_MIN_AI_MS + 4_000]] as const) {
      const s = new Store(frame()), waits: number[] = [], requests: AiJsonRequest[] = [];
      expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(retryAfter) }, answer], requests), "a", waits, { aiTimeLeftMs: () => left })).toBe("pending");
      expect(waits).toEqual([]);
      expect(requests).toHaveLength(1);
      expect([...s.spend.values()].map((x) => x.charged)).toEqual([0]);
      expect(s.jobs.get("photo-a")).toMatchObject({ deferrals: 1, done: false });
    }
  });

  it("a time-out, 408, 5xx or lost answer uses up a dispatch, keeps its full hold and spends no deferral", async () => {
    const s = new Store(frame()), requests: AiJsonRequest[] = [];
    expect(await timedRun(s, "photo-a", scripted([{ unknown: true }, { unknown: true }], requests), "a")).toBe("pending");
    expect(s.jobs.get("photo-a")).toMatchObject({ deferrals: 0, dispatches: 2, done: false });
    expect([...s.spend.values()].map((x) => [x.reserved, x.charged])).toEqual([[10_000, null], [10_000, null]]);
    // As before #868: two counted dispatches, so the next run makes no call and the unread items go to the team.
    expect(await timedRun(s, "photo-a", scripted([answer], requests), "b")).toBe("attempts");
    expect(requests).toHaveLength(2);
    expect(s.teamQueue()).toHaveLength(3);
  });

  it("a photo deferred by clean 429s goes to the team only after the last deferral, and their holds are all freed", async () => {
    const s = new Store(frame()), requests: AiJsonRequest[] = [];
    for (let n = 1; n <= MARKING_MAX_DEFERRALS; n++) {
      expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }], requests), `run-${n}`)).toBe("pending");
      expect(s.jobs.get("photo-a")).toMatchObject({ deferrals: n, done: false });
      expect(s.teamQueue()).toHaveLength(0);
    }
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }], requests), "last")).toBe("attempts");
    expect(s.jobs.get("photo-a")!.done).toBe(true);
    expect(s.teamQueue()).toHaveLength(3);
    expect([...s.spend.values()].every((x) => x.charged === 0)).toBe(true);
    expect(requests).toHaveLength(MARKING_MAX_DEFERRALS + 1);
  });

  it("a deferred photo is marked by a later run with its two dispatches", async () => {
    const s = new Store(frame());
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }]), "a")).toBe("pending");
    expect(await timedRun(s, "photo-a", scripted([{ unknown: true }, answer]), "b")).toBe("finished");
    expect(s.jobs.get("photo-a")!.dispatches).toBe(3);
  });

  it("a failure that may have been charged still uses up a dispatch and keeps its hold", async () => {
    const s = new Store(frame());
    expect(await timedRun(s, "photo-a", scripted([{ unknown: true }, { unknown: true }]), "a")).toBe("pending");
    expect(s.jobs.get("photo-a")!.deferrals).toBe(0);
    expect(await timedRun(s, "photo-a", scripted([answer]), "b")).toBe("attempts");
    expect([...s.spend.values()].map((x) => x.charged)).toEqual([null, null]);
  });

  it("a clean failure after a charged one defers, and the charged one still counts", async () => {
    const s = new Store(frame());
    expect(await timedRun(s, "photo-a", scripted([{ unknown: true }, { failure: rateLimit(1_000) }]), "a")).toBe("pending");
    expect(s.jobs.get("photo-a")!.deferrals).toBe(1);
    // The clean 429 did not count, so one counted dispatch is left: its retry is refused.
    expect(await timedRun(s, "photo-a", scripted([{ unknown: true }, answer]), "b")).toBe("attempts");
  });

  it("a job reaches all 3 deferrals with two clean 429s a run, then goes to the team: 8 dispatches, no hold kept", async () => {
    expect(MARKING_MAX_TRANSPORT_DISPATCHES).toBe(8);
    const s = new Store(frame()), requests: AiJsonRequest[] = [];
    // Each run: a 429, a short wait, its retry also a 429: two dispatches, both clean, then a deferral.
    for (let n = 1; n <= MARKING_MAX_DEFERRALS; n++) {
      expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(1_000) }, { failure: rateLimit(1_000) }], requests), `r${n}`)).toBe("pending");
      expect(s.jobs.get("photo-a")).toMatchObject({ deferrals: n, dispatches: 2 * n, done: false });
    }
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(1_000) }, { failure: rateLimit(1_000) }], requests), "last")).toBe("attempts");
    expect(s.jobs.get("photo-a")).toMatchObject({ dispatches: 8, done: true });
    expect(requests).toHaveLength(8);
    expect([...s.spend.values()].every((x) => x.charged === 0)).toBe(true);
    const full = new Store(frame());
    await full.claim({ parent: P, photo: "photo-a" }, "x", frame());
    full.jobs.get("photo-a")!.dispatches = MARKING_MAX_TRANSPORT_DISPATCHES; full.jobs.get("photo-a")!.until = 0;
    expect(await timedRun(full, "photo-a", scripted([answer]), "a")).toBe("attempts");
  });

  it("a dispatch-count refusal right after a confirmed clean 429 tells the caller about the rate limit; other refusals do not", async () => {
    for (const [refusal, told] of [["attempts", [1_000]], ["budget", []], ["price-unverified", []], ["terminal", []]] as const) {
      const s = new Store(frame()), limits: (number | null)[] = [];
      const admit = s.admit.bind(s);
      let calls = 0;
      s.admit = async (ref, token, model) => ++calls === 2 ? refusal : admit(ref, token, model);
      expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(1_000) }, answer]), "a", [], { onRateLimit: (ms) => { limits.push(ms); } })).toBe(refusal);
      expect(limits, refusal).toEqual(told);
    }
    // A refusal with no clean 429 before it is no rate limit.
    const s = new Store(frame()), limits: unknown[] = [];
    s.admit = async () => "attempts";
    expect(await timedRun(s, "photo-a", scripted([answer]), "a", [], { onRateLimit: (ms) => { limits.push(ms); } })).toBe("attempts");
    expect(limits).toEqual([]);
  });

  it("a cancelled call stops its 429 wait at once, sends no retry and defers the photo", async () => {
    const s = new Store(frame()), requests: AiJsonRequest[] = [], cancel = new AbortController();
    const started = Date.now();
    setTimeout(() => cancel.abort(), 20);
    expect(await runScanMarking(s, { parent: P, photo: "photo-a" }, "a", scripted([{ failure: rateLimit(9_000) }, answer], requests), () => new Date(s.clock).toISOString(), { signal: cancel.signal })).toBe("pending");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(requests).toHaveLength(1);
    expect(s.jobs.get("photo-a")!.deferrals).toBe(1);
  });

  it("defers only when the store confirmed the 429 clean: otherwise it counts, keeps its hold and spends no deferral", async () => {
    const s = new Store(frame()), waits: number[] = [];
    s.refuseClean = true;
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }, { failure: rateLimit(60_000) }]), "a", waits)).toBe("pending");
    expect(waits).toEqual([]);
    expect(s.jobs.get("photo-a")).toMatchObject({ deferrals: 0, dispatches: 2 });
    expect([...s.spend.values()].map((x) => x.charged)).toEqual([null, null]);
    expect(await timedRun(s, "photo-a", scripted([answer]), "b")).toBe("attempts");
  });

  it("a settle that throws still pauses the photo as pending; it is retried once at the end, never as clean, and a settled dispatch never again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const failing of ["d0", "d1"]) {
      const s = new Store(frame()), sent: [string, MarkingFailure | null][] = [];
      const settle = s.settle.bind(s);
      s.settle = async (id, cost, failure = null) => { sent.push([id, failure]); return settle(id, cost, failure); };
      s.settleFails.add(failing);
      expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(1_000) }, { failure: rateLimit(1_000) }]), "a")).toBe("pending");
      expect(s.pauses).toEqual(["pending"]);
      expect(s.jobs.get("photo-a")!.deferrals).toBe(0);
      // The failed settle is tried once more with no clean failure, so its full hold stays.
      expect(sent.filter(([id]) => id === failing).map(([, f]) => f?.kind ?? null)).toEqual(["rate-limit", null]);
      expect(s.spend.get(failing)!.charged).toBeNull();
      // Every other dispatch was settled exactly once.
      for (const id of s.spend.keys()) if (id !== failing) expect(s.settles.filter((x) => x === id)).toHaveLength(1);
    }
    // Each settle that failed twice is logged once. The handled product failure has a separate fixed code.
    expect(log.mock.calls.filter(([message]) => message === "scan.marking_failed")).toHaveLength(2);
    expect(log.mock.calls.filter(([message]) => message !== "scan.marking_failed")).toHaveLength(2);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/d0|d1|photo-a/);
    log.mockRestore();
  });

  it("a defer the store cannot answer pauses the photo as pending", async () => {
    const s = new Store(frame());
    s.deferAnswer = "throw";
    expect(await timedRun(s, "photo-a", scripted([{ failure: rateLimit(60_000) }]), "a")).toBe("pending");
    expect(s.pauses).toEqual(["pending"]);
  });

  const timeAnswer: Step = { answer: { readings: [
    { ...reading("c1-1", "11:50"), item: "c1" },
    { ...reading("c1-2", "12:10"), item: "c1" },
  ] }, cost: 321 };
  const limit = (ms: number | null): Step => ({ failure: rateLimit(ms) });
  const unknown: Step = { unknown: true };
  const captureCases: {
    name: string; steps: Step[]; notices: (number | null)[]; settles: string[]; charges: (number | null)[];
    refusal?: "attempts" | "budget" | "price-unverified" | "terminal"; failSettle?: string; refuseClean?: boolean;
  }[] = [
    { name: "wait over the cap", steps: [limit(60_000)], notices: [60_000], settles: ["d0"], charges: [0] },
    { name: "last 429 without Retry-After", steps: [limit(1_000), limit(null)], notices: [null], settles: ["d0", "d1"], charges: [0, 0] },
    { name: "last settlement throws", steps: [limit(1_000), limit(60_000)], notices: [], settles: ["d0", "d1", "d1"], charges: [0, null], failSettle: "d1" },
    { name: "first settlement throws", steps: [limit(60_000)], notices: [], settles: ["d0", "d0"], charges: [null], failSettle: "d0" },
    { name: "store rejects clean evidence", steps: [limit(60_000), unknown], notices: [], settles: ["d0", "d1"], charges: [null, null], refuseClean: true },
    { name: "both attempts fail without known cost", steps: [unknown, unknown], notices: [], settles: ["d0", "d1"], charges: [null, null] },
    { name: "retry fails without a 429", steps: [limit(1_000), unknown], notices: [], settles: ["d0", "d1"], charges: [0, null] },
    { name: "retry succeeds", steps: [limit(1_000), timeAnswer], notices: [], settles: ["d0", "d1"], charges: [0, 321] },
    { name: "dispatch-count refusal after a clean 429", steps: [limit(1_000)], notices: [1_000], settles: ["d0"], charges: [0], refusal: "attempts" },
    ...(["budget", "price-unverified", "terminal"] as const).map(refusal => ({
      name: `${refusal} refusal after a clean 429`, steps: [limit(1_000)], notices: [], settles: ["d0"], charges: [0], refusal,
    })),
  ];
  it.each(captureCases)("finishes an optional time reading and reports only its last confirmed rate limit: $name", async (row) => {
    const f = frame();
    f.held = new Map([[1, "covered"], [2, "covered"], [3, "covered"]]);
    const start = { x: 10, y: 300, width: 40, height: 25 }, finish = { ...start, x: 80 };
    f.timeLogFields = [{ name: "start", box: start, reach: start }, { name: "finish", box: finish, reach: finish }];
    f.cropTimeBox = async () => new Uint8Array([1]);
    const s = new Store(f), notices = vi.fn(), admit = s.admit.bind(s);
    if (row.failSettle) s.settleFails.add(row.failSettle);
    s.refuseClean = row.refuseClean ?? false;
    let admission = 0;
    s.admit = async (ref, token, model) => ++admission === 2 && row.refusal ? row.refusal : admit(ref, token, model);
    expect(await timedRun(s, f.photo, scripted([...row.steps]), "capture", [], { onRateLimit: notices })).toBe("finished");
    expect(notices.mock.calls).toEqual(row.notices.map(ms => [ms]));
    expect(s.settles).toEqual(row.settles);
    expect([...s.spend.values()].map(receipt => [receipt.reserved, receipt.charged])).toEqual(row.charges.map(charge => [10_000, charge]));
    expect(s.jobs.get(f.photo)).toMatchObject({ done: true, deferrals: 0 });
    expect(s.pauses).toEqual([]);
    expect(s.events).toEqual([]);
  });

  it("tells the caller about a confirmed rate limit with its Retry-After, and about nothing else", async () => {
    const limits: (number | null)[] = [];
    const onRateLimit = (ms: number | null) => { limits.push(ms); };
    await timedRun(new Store(frame()), "photo-a", scripted([{ failure: rateLimit(60_000) }]), "a", [], { onRateLimit });
    await timedRun(new Store(frame()), "photo-a", scripted([{ unknown: true }, { unknown: true }]), "a", [], { onRateLimit });
    await timedRun(new Store(frame()), "photo-a", scripted([{ failure: rateLimit(1_000) }, answer]), "a", [], { onRateLimit });
    expect(limits).toEqual([60_000]);
  });
});

describe("two-ways AI marking", () => {
  it("routes a two-ways item through the AI path, with no parent method or parent state", () => {
    const f = twoWaysFrame(), e = expectedItems(f)[0];
    expect(e.method).toBe("code");
    expect(e).not.toHaveProperty("review");
    expect(e.scoredRegions).toEqual(["method-1", "method-2", "answer"]);
    expect(e.mastery).toEqual({ eligible: true, reason: null });
    expect(firstObservation(e, f.photo)).toMatchObject({ state: "pending", method: "code", result: null });
  });
  it("asks the AI to read both methods and judge each one, with the question and no answer key in the request", () => {
    const f = twoWaysFrame(), request = markingRequest(f, new Uint8Array([1]));
    const part = request.content[0];
    expect(part.type).toBe("text");
    const items = JSON.parse((part as { text: string }).text).items;
    expect(items.map((i: { region: string; kind: string }) => [i.region, i.kind])).toEqual([["r1", "method"], ["r1-2", "method"], ["r1-3", "number"]]);
    expect(items[0].question).toBe("27 + 39 = ?"); expect(items[2]).not.toHaveProperty("question");
    expect(JSON.stringify(items)).not.toContain("66");
    expect(request.system).toContain("method region");
    expect(request.system).toMatch(/does-not-solve/);
    expect(MARKING_PROMPT_VERSION).toBe("whole-page-scalar-readings-v13");
    const props = (request.schema as { properties: { readings: { items: { required: string[]; properties: { verdict: unknown; reason: unknown } } } } }).properties.readings.items;
    expect(props.required).toEqual(expect.arrayContaining(["verdict", "reason"]));
  });
  it("pins the current prompt and output schema for comparison runs", () => {
    const request = markingRequest(twoWaysFrame(), new Uint8Array([1]));
    // Changing either needs the controller's approval: the paid run is valid only for what ships.
    expect(createHash("sha256").update(JSON.stringify({ system: request.system, schema: request.schema, effort: request.effort, maxTokens: request.maxTokens })).digest("hex")).toBe(FROZEN_PROMPT_SHA256);
    expect(MARKING_PROMPT_VERSION).toBe("whole-page-scalar-readings-v13");
  });
  it("tells the AI to report a step it cannot read and never to leave out or tidy a step", () => {
    const system = markingRequest(twoWaysFrame(), new Uint8Array([1])).system!;
    expect(system).toMatch(/any step cannot be read exactly, report uncertain with issue unreadable/);
    expect(system).toMatch(/never leave out or tidy a step/);
    expect(system).toMatch(/An inverse operation on the question's numbers is a way to solve it/);
    expect(system).toMatch(/final line/);
  });
  it("accepts a verdict only on a method region in strict output", () => {
    const f = twoWaysFrame(), good = twoWaysOutput(GOOD_ONE, GOOD_TWO, "66");
    expect(validMarkingOutput(f, good)).toBe(true);
    const onAnswer = structuredClone(good); onAnswer.readings[2].verdict = "solves";
    expect(validMarkingOutput(f, onAnswer)).toBe(false);
    const missing = structuredClone(good); missing.readings[0].verdict = null;
    expect(validMarkingOutput(f, missing)).toBe(false);
    const made = structuredClone(good); (made.readings[0] as { verdict: unknown }).verdict = "maybe";
    expect(validMarkingOutput(f, made)).toBe(false);
    const long = structuredClone(good); long.readings[0].reason = "x".repeat(121);
    expect(validMarkingOutput(f, long)).toBe(false);
  });

  // Since the narrow allow-list (D-302), only the book's two shapes have templates. 36 + 47 has none, so every pair on it,
  // however good, goes to our team. The earlier reviews' cases on it stay not Right.
  it.each([
    ["split one addend and compensation", "36 + 40 = 76\n76 + 7 = 83", "36 + 50 = 86\n86 - 3 = 83"],
    ["partial sums and split one addend", "30 + 40 = 70\n6 + 7 = 13\n70 + 13 = 83", "36 + 40 = 76\n76 + 7 = 83"],
    ["the question with the answer filled in, and its check", "36 + 47 = 83", "83 - 47 = 36"],
    ["the answer added and taken away again", "36 + 83 - 36 = 83", "47 + 36 = 83"],
  ])("sends %s on 36 + 47 to our team, never Right", (_name, one, two) => {
    const { o, label } = markSum(one, two);
    expect(o).toMatchObject({ state: "pending", result: null, issue: "method-form" });
    expect(label).toBe("Our team is checking this answer.");
  });
  it.each([
    ["the question with the answer filled in", "36 + 47 = 83", "83 - 47 = 36"],
    ["identity lines", "83 = 83\n36 = 36\n1 + 1 = 2", "30 + 40 = 70\n6 + 7 = 13\n70 + 13 = 83"],
  ])("is Wrong when the AI says does-not-solve: %s", (_name, one, two) => {
    const { o, label } = markSum(one, two, ["does-not-solve", "solves"]);
    expect(o).toMatchObject({ state: "scored", result: "wrong", issue: "method-wrong" });
    expect(label).toBe("Wrong. One way does not solve the question.");
  });
  it("is Wrong for 100 + 700 = 800 on 8 x ? = 800 when the AI says does-not-solve", () => {
    const f = sumFrame("8 × ? = 800", { kind: "divide", operands: [800, 8] }, 100);
    const { o } = markSum("100 + 700 = 800", "8 × 50 = 400\n8 × 50 = 400\n400 + 400 = 800\n50 + 50 = 100", ["does-not-solve", "solves"], "100", f);
    expect(o).toMatchObject({ state: "scored", result: "wrong", issue: "method-wrong" });
  });
  it.each(["36 + 40 = 76 + 7 = 83", "6 + 7 = 13 + 70 = 83"])("keeps the run-on chain %j unsure, not Wrong", one => {
    expect(markSum(one, "36 + 50 = 86\n86 - 3 = 83")).toMatchObject({ o: { state: "pending", result: null, issue: "method-form" }, label: "Our team is checking this answer." });
  });
  it("still marks a chain Wrong when a step is false however it is read", () => {
    expect(markSum("36 + 40 = 77 + 6 = 83", "36 + 50 = 86\n86 - 3 = 83").o).toMatchObject({ state: "scored", result: "wrong" });
  });
  it("makes a false jump Wrong even when the AI says solves", () => {
    expect(markSum("36 +40 → 77 +6 → 83", "47 +30 → 77 +6 → 83").o).toMatchObject({ state: "scored", result: "wrong" });
  });
  it("cannot check jumps with no operation, and keeps them unsure", () => {
    expect(markSum("36 → 76 → 83", "47 +30 → 77 +6 → 83").o).toMatchObject({ state: "pending", result: null, issue: "method-form" });
  });

  // The book's page 22 question, 7 × 360 = ?: split by place value and strip zeros are two templates.
  const SPLIT = "7 × 300 = 2100\n7 × 60 = 420\n2100 + 420 = 2520", STRIP = "36 × 7 = 252\n252 × 10 = 2520";
  const book22 = () => sumFrame("7 × 360 = ?", { kind: "multiply", operands: [7, 360] }, 2520);
  const read22 = (one: string | null, two: string | null, answer: string | null, issue: string | null = null, verdicts: readonly [Verdict, Verdict] = ["solves", "solves"], methodMarks?: boolean) => {
    const f = book22(), o = readMarkingOutput(f, twoWaysOutput(one, two, answer, issue, verdicts), { methodMarks })[0];
    expect(observationProblem(o)).toBeNull();
    return { f, o, view: markingPageView([twoWaysMark(f, o)]) };
  };
  it("keeps a valid pair unsure when the AI is unsure, and when it gives no verdict", () => {
    for (const verdicts of [["unsure", "solves"], [null, "solves"]] as const) {
      const { o, view } = read22(SPLIT, STRIP, "2520", null, verdicts);
      expect(o).toMatchObject({ state: "pending", result: null });
      expect(view.items[0].label).toBe("Our team is checking this answer.");
    }
  });
  it("makes a false step Wrong even when the AI says solves", () => {
    const { o, view } = read22("7 × 300 = 2100\n7 × 60 = 410\n2100 + 410 = 2510", STRIP, "2520");
    expect(o).toMatchObject({ state: "scored", result: "wrong", issue: "method-wrong" });
    expect(view.items[0].label).toBe("Wrong. One way does not solve the question.");
  });
  it.each([
    ["a wrong final answer", SPLIT, STRIP, "2420", "wrong", "Wrong"],
    ["a false step", "7 × 300 = 2000\n2000 + 420 = 2420", STRIP, "2520", "wrong", "Wrong. One way does not solve the question."],
    ["a missing first method", "", STRIP, "2520", "wrong", "Wrong. One way is missing."],
    ["a missing second method", SPLIT, "", "2520", "wrong", "Wrong. One way is missing."],
    ["a missing answer", SPLIT, STRIP, "", "wrong", "Wrong"],
    ["a false method beside an unreadable answer", "7 × 300 = 2000", STRIP, null, "wrong", "Wrong"],
    ["nothing written", "", "", "", "blank", "Blank"],
    ["both valid methods and the right answer", SPLIT, STRIP, "2520", "right", "Right"],
  ] as const)("marks %s", (_name, one, two, answer, result, label) => {
    const { o, view } = read22(one, two, answer);
    expect(o).toMatchObject({ state: "scored", method: "code", result, actor: "system" });
    expect(view.items[0].label).toBe(label);
    expect(view.completion).toMatchObject({ status: "complete", finished: 1 });
    expect(view.counts.teamChecks).toBe(0);
  });
  it.each([
    ["a blurry method", null, STRIP, "2520", "blurry", "Our team is checking this answer. The photo is blurry here."],
    ["a cut-off second method", SPLIT, null, "2520", "cut-off", "Our team is checking this answer. Part of this answer is cut off."],
    ["an unreadable answer", SPLIT, STRIP, null, "unreadable", "Our team is checking this answer."],
    ["a method the AI cannot write out", null, STRIP, "2520", "method-form", "Our team is checking this answer."],
    ["a method the model calls an answer form", null, STRIP, "2520", "answer-form", "Our team is checking this answer."],
    ["an answer the model calls an answer form", SPLIT, STRIP, null, "answer-form", "Our team is checking this answer."],
    ["a method in words", "I took the zero off and put it back", STRIP, "2520", undefined, "Our team is checking this answer."],
    ["the same method twice", STRIP, STRIP, "2520", undefined, "Our team is checking this answer."],
    ["the same steps in another order", "252 × 10 = 2520\n36 × 7 = 252", STRIP, "2520", undefined, "Our team is checking this answer."],
    ["only a number", "2520", STRIP, "2520", undefined, "Our team is checking this answer."],
    ["true steps that stop at another number", "7 × 300 = 2100", STRIP, "2520", undefined, "Our team is checking this answer."],
  ] as const)("keeps %s unsure with a plain reason and no parent prompt", (_name, one, two, answer, issue, label) => {
    const { f, o, view } = read22(one, two, answer, issue ?? null);
    expect(o).toMatchObject({ state: "pending", method: "code", result: null });
    expect(view.items[0].label).toBe(label);
    expect(view.items[0].label).not.toMatch(/please check|both methods/i);
    expect(view.completion.status).toBe("incomplete");
    expect(markingEvent(expectedItems(f)[0], o).publish).toBe(false);
  });
  it("with the switch off, sends even a valid pair to our team, never Right", () => {
    const off = read22(SPLIT, STRIP, "2520", null, ["solves", "solves"], false);
    expect(off.o).toMatchObject({ state: "pending", result: null, issue: "method-form" });
    expect(off.view.items[0].label).toBe("Our team is checking this answer.");
    expect(read22(SPLIT, STRIP, "2520").o).toMatchObject({ state: "scored", result: "right" });
  });
  it("keeps the AI's verdict and reason as evidence, and never in a label", () => {
    const f = twoWaysFrame(), o = readMarkingOutput(f, twoWaysOutput(GOOD_ONE, GOOD_TWO, "66", null, ["does-not-solve", "solves"]))[0];
    expect(o.regions[0]).toMatchObject({ verdict: "does-not-solve", verdictReason: "made-up model reason" });
    expect(markingPageView([twoWaysMark(f, o)]).items[0].label).not.toContain("made-up");
  });
  it("gives an unread two-ways item a plain label, never a request to check it", () => {
    const f = twoWaysFrame(), view = markingPageView([twoWaysMark(f, firstObservation(expectedItems(f)[0], f.photo))]);
    expect(view.items[0].label).toBe("Not marked yet");
    expect(view.items[0].state).toBe("pending");
  });
  it("shows the answer first in the reading the parent sees, within the limit", () => {
    const f = twoWaysFrame(), long = `27 + 39 = 66\n${"1 + 1 = 2\n".repeat(17)}`.trim();
    const o = readMarkingOutput(f, twoWaysOutput(long, GOOD_TWO, "66"))[0];
    expect(o.readAnswerText!.startsWith("Answer: 66; Method 1: 27 + 39 = 66")).toBe(true);
    expect(o.readAnswerText!.length).toBeLessThanOrEqual(200);
  });
  it("runs one paid reading, then publishes the right item as a marking event", async () => {
    const f = book22(), s = new Store(f), requests: AiJsonRequest[] = [];
    expect(await run(s, f.photo, client(twoWaysOutput(SPLIT, STRIP, "2520"), requests, 1000))).toBe("finished");
    expect(requests).toHaveLength(1); expect(s.spend.size).toBe(1);
    const marks = await s.effective(P, C);
    expect(marks[0].observation).toMatchObject({ state: "scored", result: "right" });
    expect(s.events).toHaveLength(1); expect(s.events[0]).toMatchObject({ source: "marking", result: "right" });
    expect(markingPageView(marks).items[0]).toMatchObject({ label: "Right", canChange: true });
  });
  it("keeps the parent's correction of an AI mark", () => {
    const f = twoWaysFrame(), o = readMarkingOutput(f, twoWaysOutput(GOOD_ONE, GOOD_TWO, "66", null, ["does-not-solve", "solves"]))[0];
    const changed: Observation = { ...o, state: "parent-checked", method: "parent", actor: "parent", result: "wrong", resultVersion: 3 };
    expect(observationProblem(changed)).toBeNull();
    const view = markingPageView([twoWaysMark(f, changed)]);
    expect(view.items[0]).toMatchObject({ label: "Wrong", state: "parent-checked", canChange: true, actor: "parent" });
    expect(view.completion).toMatchObject({ status: "complete", finished: 1 });
    expect(markingEvent(expectedItems(f)[0], changed)).toMatchObject({ publish: true, result: "wrong" });
  });
  it("crops both measured work areas and the answer, and refuses missing or duplicate method geometry", () => {
    const f = twoWaysFrame();
    expect(cropPlan(f.questions)).toEqual({ notSupported: [], crops: [{ number: 1, itemId: f.questions[0].package!.id,
      regionId: "method-1", regionIds: ["method-1", "method-2", "answer"], box: { x: 10, y: 20, width: 290, height: 120 } }] });
    const q = f.questions[0]; q.regions![1].box = null;
    expect(cropPlan(f.questions).notSupported).toEqual([1]);
    expect(expectedItems(f)[0].method).toBe("code");
    expect(readMarkingOutput(f, twoWaysOutput(GOOD_ONE, GOOD_TWO, "66"))[0]).toMatchObject({ state: "pending", result: null });
    q.regions = twoWaysFrame().questions[0].regions;
    q.regions = [...q.regions!, structuredClone(q.regions![0])];
    expect(cropPlan(f.questions).notSupported).toEqual([1]);
  });
  it("also pins the request name and the item content the model sees", () => {
    const request = markingRequest(twoWaysFrame(), new Uint8Array([1]));
    expect(createHash("sha256").update(JSON.stringify({ name: request.name, content: request.content[0] })).digest("hex")).toBe(FROZEN_CONTENT_SHA256);
  });
  it("lets our team's mark finish the item, and a parent can change it afterwards", () => {
    const f = twoWaysFrame(), o = readMarkingOutput(f, twoWaysOutput(GOOD_ONE, GOOD_TWO, "66"))[0];
    const team: Observation = { ...o, state: "parent-checked", method: "parent", actor: "admin", result: "right", resultVersion: 3 };
    expect(observationProblem(team)).toBeNull();
    const view = markingPageView([twoWaysMark(f, team)]);
    expect(view.items[0]).toMatchObject({ label: "Right", state: "parent-checked", canChange: true, actor: "admin" });
    expect(view.completion).toMatchObject({ status: "complete", finished: 1 });
    expect(markingEvent(expectedItems(f)[0], team)).toMatchObject({ publish: true, result: "right" });
  });
  it("turns the switch on, so code can mark a valid pair", () => {
    expect(TWO_WAYS_METHOD_MARKS).toBe(true);
  });
  // The fourth and fifth reviews on the book's own questions. None of these is Right.
  const book78 = () => sumFrame("50 × 80 = ?", { kind: "multiply", operands: [50, 80] }, 4000);
  const book38 = () => sumFrame("60 × ? = 4800", { kind: "divide", operands: [4800, 60] }, 80);
  it.each([
    ["the review's round-and-adjust that holds the question", "5 × 8 = 40\n40 × 100 = 4000", "80 × 100 = 8000\n80 × 50 = 4000\n8000 - 4000 = 4000", book78, "4000"],
    ["strip zeros from both next to strip zeros from one", "5 × 8 = 40\n40 × 100 = 4000", "50 × 8 = 400\n400 × 10 = 4000", book78, "4000"],
    ["the inverse division next to the division with tens", "4800 ÷ 60 = 80", "480 ÷ 6 = 80", book38, "80"],
    ["the reverse check with the answer's zeros off", "4800 ÷ 60 = 80", "60 × 8 = 480\n480 × 10 = 4800\n8 × 10 = 80", book38, "80"],
  ] as const)("sends %s to our team, never Right", (_name, one, two, frame, answer) => {
    const { o, label } = markSum(one, two, ["solves", "solves"], answer, frame());
    expect(o).toMatchObject({ state: "pending", result: null });
    expect(label).toBe("Our team is checking this answer.");
  });
  it.each([
    ["strip zeros and round up", "5 × 8 = 40\n40 × 100 = 4000", "100 × 50 = 5000\n20 × 50 = 1000\n5000 - 1000 = 4000", book78, "4000"],
    ["the inverse division and a build-up", "4800 ÷ 60 = 80", "60 × 40 = 2400\n60 × 40 = 2400\n2400 + 2400 = 4800\n40 + 40 = 80", book38, "80"],
  ] as const)("marks two different templates Right: %s", (_name, one, two, frame, answer) => {
    expect(markSum(one, two, ["solves", "solves"], answer, frame())).toMatchObject({ o: { state: "scored", result: "right" }, label: "Right" });
  });
});

describe("write-words whole-page reading", () => {
  it.each([["7:56", "07:56"], ["8 by 4", "8 x 4"], ["a different colour", "not red"]])("keeps a clear alternate form of %s for our team instead of marking it wrong", (key, text) => {
    const f = wordsFrame(), item = f.questions[0].package!.item!;
    const box = item.regions[0]; if (box.kind === "box") box.answer = { type: "text", value: key };
    const check = item.checks[0]; if (check.kind === "template") check.source.answer = `'${key}'`;
    expect(checkQuestionPackage(f.questions[0].package)).toMatchObject({ ok: true });
    const o = readMarkingOutput(f, output([text]))[0];
    expect(o).toMatchObject({ state: "pending", result: null, certainty: "certain", readAnswerText: text, issue: "answer-form" });
    expect(observationProblem(o)).toBeNull();
    expect(markingEvent(expectedItems(f)[0], o).publish).toBe(false);
    const judged: Observation = { ...o, state: "parent-checked", method: "parent", actor: "parent", result: "wrong", resultVersion: 2 };
    expect(markingPageView([{ expected: expectedItems(f)[0], observation: judged, originalEvent: null, eventId: null, at: "2026-11-06T12:00:00Z", model: null, prompt: null }]).completion.status).toBe("complete");
    expect(judged.readAnswerText).toBe(text);
  });
  it.each([
    ["addition", "right"], ["  ADDITION  ", "right"], ["subtraction", null], ["66", null], ["", "blank"], [null, null],
  ] as const)("code checks %j against the stored template rule", (text, result) => {
    const f = wordsFrame(), o = readMarkingOutput(f, output([text]))[0];
    expect(o.result).toBe(result);
    expect(o.readAnswerText).toBe(text);
    expect(o.regions).toHaveLength(1);
    expect(o.regions[0].regionId).toBe("words");
    expect(observationProblem(o)).toBeNull();
    const view = markingPageView([{ expected: expectedItems(f)[0], observation: o, originalEvent: null, eventId: null, at: "2026-11-06T12:00:00Z", model: null, prompt: null }]);
    expect(view.completion.status).toBe(result === null ? "incomplete" : "complete");
  });
  it.each([
    { readings: [] },
    { readings: [...output(["addition"]).readings, ...output(["subtraction"]).readings] },
    { readings: [{ item: "i1", region: "r1", state: "blank", text: null }] },
    { readings: [{ item: "i1", region: "r1", state: "written", text: "addition", issue: "crossed-out" }] },
    { readings: [{ item: "i1", region: "r1", state: "uncertain", text: "addition" }] },
  ])("missing, duplicate or ambiguous words stay pending", bad => {
    const o = readMarkingOutput(wordsFrame(), bad)[0];
    expect(o).toMatchObject({ state: "pending", result: null });
    expect(observationProblem(o)).toBeNull();
  });
  it("does not trust an unchecked stored word, a changed template key or model verdict", () => {
    const unchecked = wordsFrame(); unchecked.questions[0].package!.item!.checks = [];
    expect(readMarkingOutput(unchecked, output(["addition"]))[0].result).toBeNull();
    const changed = wordsFrame();
    const r = changed.questions[0].package!.item!.regions[0];
    if (r.kind === "box") r.answer = { type: "text", value: "subtraction" };
    expect(readMarkingOutput(changed, output(["subtraction"]))[0].result).toBeNull();
    const bad = output(["subtraction"]); Object.assign(bad.readings[0], { result: "right", answer: "subtraction" });
    expect(readMarkingOutput(wordsFrame(), bad)[0]).toMatchObject({ result: null, state: "pending", issue: "answer-form", readAnswerText: "subtraction" });
  });
  it("dispatches one text region without its answer key, and retains one result on a retake", async () => {
    const f = wordsFrame(), retake = structuredClone(f); retake.photo = "words-retake";
    const s = new Store(f, retake), requests: AiJsonRequest[] = [];
    expect(await run(s, f.photo, client(output(["addition"]), requests))).toBe("finished");
    expect(s.events).toHaveLength(1);
    expect(markingPageView(await s.effective(P, C)).completion.status).toBe("complete");
    expect(requests).toHaveLength(1);
    expect(requests[0].system).toContain("For a text region");
    const data = (requests[0].content[0] as { text: string }).text;
    expect(JSON.parse(data).items).toEqual([{ item: "i1", region: "r1", kind: "text", box: { x: 10, y: 30, width: 200, height: 30 } }]);
    for (const secret of ["addition", "subtraction", P, C, W, "words", "template"]) expect(data).not.toContain(secret);
    expect(cropPlan(f.questions)).toMatchObject({ notSupported: [], crops: [{ regionId: "words" }] });
    expect(await run(s, retake.photo, client(output(["subtraction"]), requests))).toBe("finished");
    expect(requests).toHaveLength(1); expect(s.events).toHaveLength(1);
    expect((await s.effective(P, C))[0].observation.readAnswerText).toBe("addition");
  });
});

describe("#715: no screen asks a parent to judge an answer", () => {
  const ASKS_PARENT = /please check|check this answer|check both|is (it|this) right\?/i;
  const numberWordsFrame = (key: string) => {
    const f = wordsFrame(), item = f.questions[0].package!.item!;
    f.questions[0].package!.text = "Write 42 in words.";
    const box = item.regions[0]; if (box.kind === "box") box.answer = { type: "text", value: key };
    item.checks = [{ kind: "template", region: "words", source: { answer: `'${key}'`, check: null, derived: [], values: null, slots: [] } }];
    expect(checkQuestionPackage(f.questions[0].package)).toMatchObject({ ok: true });
    return f;
  };
  const view = (f: MarkingFrame, o: Observation, model: string | null = MARKING_MODEL) =>
    markingPageView([{ expected: expectedItems(f)[0], observation: o, originalEvent: null, eventId: null, at: "2026-11-07T12:00:00Z", model, prompt: null }]);
  it.each([["Forty Two", "right"], ["forty-two", "right"], ["FORTY TWO", "right"], ["fourty two", "right"], ["forty-three", "wrong"], ["twenty-four", "wrong"]] as const)(
    "a clear write-words reading %j of the key forty-two is marked %s by code", (text, result) => {
      const f = numberWordsFrame("forty-two"), o = readMarkingOutput(f, output([text]))[0];
      expect(o).toMatchObject({ state: "scored", result, readAnswerText: text });
      expect(observationProblem(o)).toBeNull();
      expect(view(f, o).items[0].label).toBe(result === "right" ? "Right" : "Wrong");
    });
  it("an unclear write-words reading is unsure: our team checks it and the parent is asked nothing", () => {
    const f = numberWordsFrame("forty-two"), o = readMarkingOutput(f, output(["42"]))[0];
    expect(o).toMatchObject({ state: "pending", result: null });
    const item = view(f, o).items[0];
    expect(item.label).toBe("Our team is checking this answer.");
    expect(item.canChange).toBe(false);
    expect(item.label).not.toMatch(ASKS_PARENT);
  });
  it("an item that is not read yet says Not marked yet, with no change control", () => {
    const f = frame(), e = expectedItems(f)[0];
    const item = view(f, firstObservation(e, f.photo), null).items[0];
    expect(item).toMatchObject({ label: "Not marked yet", canChange: false, result: null });
    // A reading in hand is the team's even before the row records its model.
    const read = readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text: null, issue: "unreadable" }] })[0];
    expect(view(f, read, null).items[0].label).toBe("Our team is checking this answer.");
    // One rule with admin_scan_team_queue: a row the AI processed (model set) with no reading also waits for our team.
    expect(waitsForTeam({ observation: firstObservation(e, f.photo), model: MARKING_MODEL })).toBe(true);
    expect(waitsForTeam({ observation: firstObservation(e, f.photo), model: null })).toBe(false);
    expect(waitsForTeam({ observation: read, model: null })).toBe(true);
  });
  it.each(["unreadable", "crossed-out", "multiple-marks", "missing", "incomplete", "answer-form"] as const)(
    "an unsure reading (%s) says our team is checking it", (issue) => {
      const f = frame(), o = readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text: null, issue }] })[0];
      const v = view(f, { ...o, issue });
      // Exactly this: a clear photo the AI was unsure of is not "unreadable", so no reason is guessed for the parent.
      expect(v.items[0]).toMatchObject({ label: "Our team is checking this answer.", canChange: false });
      expect(v.counts).toMatchObject({ teamChecks: 1, pending: 0 });
    });
  it.each([["blurry", "The photo is blurry here."], ["cut-off", "Part of this answer is cut off."]] as const)(
    "a bad photo (%s) can still ask for a new photo, and asks for no judgment", (issue, reason) => {
      const f = frame(), o = readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text: null, issue }] })[0];
      const label = view(f, o).items[0].label;
      expect(label).toBe(`Our team is checking this answer. ${reason}`);
      expect(label).not.toMatch(ASKS_PARENT);
    });
  it("an item waiting for a person (an old parent-checked format) is our team's, not the parent's", () => {
    // A format a person checks: an item the package marks parentChecked, with no automatic score.
    const f = twoWaysFrame(), item = f.questions[0].package!.item!;
    item.scorable = false; item.parentChecked = true;
    const e = expectedItems(f)[0];
    expect(e.method).toBe("parent");
    const v = view(f, firstObservation(e, f.photo), null);
    expect(v.items[0]).toMatchObject({ label: "Our team is checking this answer.", canChange: false });
    expect(v.counts).toMatchObject({ teamChecks: 1 });
  });
  it("a team mark is the effective mark: it finishes the item, publishes its result and the parent can still change it", () => {
    const f = frame(), e = expectedItems(f)[0];
    const unsure = readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text: null, issue: "unreadable" }] })[0];
    const team: Observation = { ...unsure, resultVersion: 2, state: "parent-checked", method: "parent", actor: "admin", result: "wrong" };
    expect(observationProblem(team)).toBeNull();
    expect(markingEvent(e, team)).toMatchObject({ publish: true, result: "wrong" });
    const intent = { key: markingOriginalKey(e), parentId: P, childId: C, source: "marking", question: { source: "workbook", workbookId: W, page: 3, question: 1 }, skill: { standard: STANDARD.code, skills: [STANDARD.skills[0].id] }, result: "wrong", stuckStep: "x", mistake: "y", hints: 0, timeMs: null, occurredAt: "2026-11-07T12:00:00Z", evidence: { kind: "scan", id: f.photo } } as NewLearningEvent;
    const mark = (o: Observation): EffectiveMark => ({ expected: e, observation: o, originalEvent: intent, eventId: "event-1", at: "2026-11-07T12:00:00Z", model: MARKING_MODEL, prompt: null });
    const v = markingPageView([mark(team)]);
    expect(v.completion).toMatchObject({ status: "complete", finished: 1 });
    expect(v.items[0]).toMatchObject({ label: "Wrong", actor: "admin", canChange: true });
    expect(effectiveMarkingEvents([], [mark(team)])[0]).toMatchObject({ id: "event-1", result: "wrong", mistake: null, stuckStep: null });
    const parent: Observation = { ...team, resultVersion: 3, actor: "parent", result: "right" };
    expect(markingPageView([mark(parent)]).items[0]).toMatchObject({ label: "Right", actor: "parent", canChange: true });
    expect(effectiveMarkingEvents([], [mark(parent)])[0]).toMatchObject({ result: "right" });
    expect(effectiveSkillMarks([mark(parent)])[0]).toMatchObject({ right: true });
  });
});

describe("fraction and mixed-number scan responses", () => {
  it.each(["-1 1/-4", "1 1/-4", "1 1/+4", "-1 1/+4"])("R3-01 keeps mixed-number signed denominator %s pending with no right event", async text => {
    const f = numericFrame({ type: "mixed", whole: 1, numerator: 1, denominator: 4 }, "'1 1/4'");
    const read = readMarkingOutput(f, output([text]))[0];
    expect(read).toMatchObject({ state: "pending", result: null, readAnswerText: text });
    const s = new Store(f);
    expect(await run(s, f.photo, client(output([text])))).toBe("finished");
    const view = markingPageView(await s.effective(P, C));
    expect(view.completion.status).toBe("incomplete");
    expect(view.items[0].result).toBeNull(); expect(s.events).toHaveLength(0);
    expect((await s.effective(P, C))[0].observation.readAnswerText).toBe(text);
  });
  it("keeps ordinary mixed signs, single-fraction signs and a clear zero denominator distinct", () => {
    const mixed = numericFrame({ type: "mixed", whole: 1, numerator: 1, denominator: 4 }, "'1 1/4'");
    expect(readMarkingOutput(mixed, output(["1 1/4"]))[0].result).toBe("right");
    expect(readMarkingOutput(mixed, output(["-1 1/4"]))[0].result).toBe("wrong");
    expect(readMarkingOutput(mixed, output(["1 1/0"]))[0].result).toBe("wrong");
    const fraction = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'");
    expect(readMarkingOutput(fraction, output(["-1/-9"]))[0].result).toBe("right");
    expect(readMarkingOutput(fraction, output(["1/-9"]))[0].result).toBe("wrong");
  });
  it.each([
    ["1/9", "right"], ["2/18", "right"], [" 1 / 9 ", "right"], ["-1/9", "wrong"], ["1/0", "wrong"],
    ["0/0", "wrong"], ["2/9", "wrong"], ["19", "wrong"], ["1/?", null], ["1//9", null], ["1/9 or 2/9", null], ["", "blank"], [null, null],
  ] as const)("checks the exact rational form %j", (text, result) => {
    const f = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'");
    const o = readMarkingOutput(f, output([text]))[0];
    expect(o.result).toBe(result); expect(o.readAnswerText).toBe(text); expect(observationProblem(o)).toBeNull();
  });
  it.each(["5/4", "1 1/4", "10/8"])("accepts %s for a template's exact mixed amount", text => {
    const f = numericFrame({ type: "mixed", whole: 1, numerator: 1, denominator: 4 }, "'1 1/4'");
    expect(readMarkingOutput(f, output([text]))[0].result).toBe("right");
  });
  it("uses the operation's accepted forms and required simplification", () => {
    const f = numericFrame({ type: "fraction", numerator: 7, denominator: 8 }, "'7/8'"), q = f.questions[0];
    q.package = structuredClone(FIXTURES.D_SIMPLEST);
    q.package.item = { format: "write-number", scorable: true, parentChecked: false, error: null,
      regions: [{ id: "answer", kind: "box", label: null, answer: q.package.answer!.value }], checks: [{ kind: "operation", region: "answer" }] };
    expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
    expect(readMarkingOutput(f, output(["7/8"]))[0].result).toBe("right");
    expect(readMarkingOutput(f, output(["14/16"]))[0].result).toBe("wrong");
    q.package.text = "Add the fractions.";
    q.package.answer!.accepted = [{ type: "fraction", numerator: 14, denominator: 16 }, { type: "number", value: 0.875 }];
    expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
    expect(readMarkingOutput(f, output(["14/16"]))[0].result).toBe("right");
    expect(readMarkingOutput(f, output([".875"]))[0].result).toBe("right");
    expect(readMarkingOutput(f, output([".87500000000000001"]))[0].result).toBeNull();
  });
  it("keeps an ambiguous fraction bar or sign pending and refuses a rounded integer part", () => {
    const f = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'");
    for (const text of ["19", "1/9", "-1/9"]) expect(readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text, issue: "unreadable" }] })[0].result).toBeNull();
    expect(readMarkingOutput(f, output(["9007199254740993/81064793292668937"]))[0].result).toBeNull();
  });
  it("does not compare a linked equation's example fraction as its only accepted answer", () => {
    const f = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'");
    f.questions[0].package!.item!.checks = [{ kind: "equations", different: false, numbers: "any", equations: [{
      left: { region: "answer" }, op: "×", right: { type: "number", value: 0 }, result: { type: "number", value: 0 },
    }] }];
    expect(checkQuestionPackage(f.questions[0].package)).toMatchObject({ ok: true });
    expect(readMarkingOutput(f, output(["2/9"]))[0]).toMatchObject({ state: "pending", result: null });
  });
  it("finishes a fraction page with one event, one crop and no extra attempt on retake", async () => {
    const f = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'"), retake = structuredClone(f); retake.photo = "fraction-retake";
    const s = new Store(f, retake), requests: AiJsonRequest[] = [];
    expect(await run(s, f.photo, client(output(["2/18"]), requests))).toBe("finished");
    expect(markingPageView(await s.effective(P, C)).completion.status).toBe("complete"); expect(s.events).toHaveLength(1);
    const data = (requests[0].content[0] as { text: string }).text;
    expect(JSON.parse(data).items[0].kind).toBe("fraction"); expect(data).not.toContain("1/9");
    expect(cropPlan(f.questions)).toMatchObject({ notSupported: [], crops: [{ regionId: "answer" }] });
    expect(await run(s, retake.photo, client(output(["1/9"]), requests))).toBe("finished"); expect(requests).toHaveLength(1); expect(s.events).toHaveLength(1);
    expect((await s.effective(P, C))[0].observation.readAnswerText).toBe("2/18");
  });
  it("serializes fraction photos across devices and lets a retake resolve unreadable writing once", async () => {
    const f = numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'"), b = structuredClone(f); b.photo = "fraction-device-b";
    const s = new Store(f, b), held = deferred<unknown>(), started = deferred<void>(), requests: AiJsonRequest[] = [];
    const first = run(s, f.photo, client(async () => { started.resolve(); return held.promise; }, requests)); await started.promise;
    expect(await run(s, b.photo, client(output(["1/9"]), requests))).toBe("busy");
    held.resolve(output([null])); expect(await first).toBe("finished"); expect(s.events).toHaveLength(0);
    expect(await run(s, b.photo, client(output(["2/18"]), requests))).toBe("finished");
    expect(s.events).toHaveLength(1); expect(requests).toHaveLength(2);
    expect(markingPageView(await s.effective(P, C)).completion.status).toBe("complete");
  });
});

describe("decimal scan responses", () => {
  it.each([
    ["6.1", "right"], ["06.100", "right"], ["+6.1", "right"], ["-6.1", "wrong"], ["61", "wrong"], ["6.01", "wrong"],
    ["6.1000000000000001", null], ["6,1", null], ["6.?", null], ["", "blank"], [null, null],
  ] as const)("keeps every decimal digit in %j", (text, result) => {
    const f = numericFrame({ type: "number", value: 6.1 }, "6.1"), o = readMarkingOutput(f, output([text]))[0];
    expect(o.result).toBe(result); expect(o.readAnswerText).toBe(text); expect(observationProblem(o)).toBeNull();
  });
  it("supports negative keys, zero and an omitted leading zero without losing precision", () => {
    for (const [key, text] of [[-0.5, "-.50"], [0, "00.00"], [0.5, ".500"]] as const) {
      const f = numericFrame({ type: "number", value: key }, String(key));
      expect(readMarkingOutput(f, output([text]))[0].result).toBe("right");
    }
  });
  it("does not turn an ambiguous decimal point into a digit or a blank", () => {
    const f = numericFrame({ type: "number", value: 6.1 }, "6.1");
    expect(readMarkingOutput(f, { readings: [{ item: "i1", region: "r1", state: "uncertain", text: "61", issue: "unreadable" }] })[0]).toMatchObject({ state: "pending", result: null, readAnswerText: "61" });
  });
});

it.each(["friday-5", "mixed-set", "show-what-you-know", "practice", "review"])("uses frozen %s teaching for page mastery", async (part) => {
  const f = frame("review-photo", [1, 1, 1, 1, 1, 1]);
  f.questions[5].teaching!.part = part;
  const store = new Store(f);
  expect(await run(store, f.photo, client(output(["1", "1", "1", "1", "1", "1"])))).toBe("finished");
  const originals = (await store.effective(P, C)).map((mark, n) => ({ ...mark, at: `2026-11-0${n + 1}T12:00:00Z`, originalEvent: { ...mark.originalEvent!, occurredAt: `2026-11-0${n + 1}T12:00:00Z` } }));
  const marks = effectiveSkillMarks(originals);
  const approved = ["friday-5", "mixed-set", "show-what-you-know"].includes(part);
  expect(marks.map((m) => m.review)).toEqual([false, false, false, false, false, approved]);
  const state = skillStates({ schoolGrade: 2, tests: [], workbookStandards: [STANDARD.code], marks }).find((s) => s.standard === STANDARD.code);
  expect(state?.state).toBe(approved ? "mastered" : "working_on");
});

it.each(["correction", "same-result save"])("keeps mastery when a later %s replaces an October mark (#886)", async (change) => {
  const f = frame("dated-photo", [1, 1, 1, 1, 1, 1]);
  const standard = BC_SKILL_MAP.standards.find((s) => s.code === "3.3")!;
  for (const q of f.questions) q.package!.skill = { standard: standard.code, skills: [standard.skills[0].id] };
  f.questions[5].teaching!.part = "friday-5";
  const store = new Store(f);
  await run(store, f.photo, client(output([change === "correction" ? "0" : "1", "1", "1", "1", "1", "1"])));
  const dates = ["01", "01", "02", "02", "03", "04"];
  const originals = (await store.effective(P, C)).map((m, n) => ({
    ...m, at: `2026-10-${dates[n]}T19:00:00Z`,
    originalEvent: { ...m.originalEvent!, occurredAt: `2026-10-${dates[n]}T19:00:00Z` },
  }));
  const state = (items: EffectiveMark[]) => skillStates({ schoolGrade: 3, tests: [], workbookStandards: [], marks: effectiveSkillMarks(items) }).find((s) => s.standard === "3.3");
  expect(state(originals)).toMatchObject({ state: "mastered", evidenceAt: "2026-10-04T19:00:00.000Z" });
  const changed = originals.map((m, n) => n === 0 ? {
    ...m, at: "2026-11-02T20:00:00Z",
    observation: { ...m.observation, result: "right" as const, actor: "parent" as const, resultVersion: m.observation.resultVersion + 1 },
  } : m);
  expect(state(changed)).toMatchObject({ state: "mastered", evidenceAt: "2026-10-04T19:00:00.000Z" });
  expect(effectiveSkillMarks(changed)[0]).toMatchObject({ right: true, at: "2026-10-01T19:00:00Z" });
  const memory = memoryChildProfiles({ children: [{ id: C, parentId: P, grade: 3 }] });
  const profiles = { ...memory.profiles, marks: async () => ({ revision: 1, items: originals }) };
  expect((await rebuildChildProfile(C, { profiles, events: memory.events })).built).toBe(true);
  expect(memory.history().filter((row) => row.standard === "3.3").map((row) => row.state)).toEqual(["mastered"]);
  profiles.marks = async () => ({ revision: 2, items: changed });
  expect((await rebuildChildProfile(C, { profiles, events: memory.events })).built).toBe(true);
  expect(memory.history().filter((row) => row.standard === "3.3").map((row) => row.state)).toEqual(["mastered"]);
});

describe("S4 whole-page readings", () => {
  it("sends the printed box and bounded reach while excluding the tick and work areas", () => {
    const f = { ...tickFrame(), contentBounds: { x: 0, y: 0, width: 400, height: 300 } };
    const read = markingRequest(f, new Uint8Array());
    const [part] = read.content;
    if (part.type !== "text") throw new Error("expected alias payload");
    const { items } = JSON.parse(part.text);
    expect(items[0]).not.toHaveProperty("reach");
    expect(items[1]).toMatchObject({ box: { x: 220, y: 30, width: 80, height: 30 },
      reach: { x: 210, y: 15, width: 130, height: 50 } });
    expect(items).toHaveLength(2);
  });

  it("keeps another answer's ink ambiguous and parses a complete comma-formatted reading", () => {
    const f = { ...frame("photo-a", [20000, 9]), contentBounds: { x: 0, y: 0, width: 400, height: 300 } };
    const [first, second] = readMarkingOutput(f, { readings: [
      { item: "i1", region: "r1", text: "20,000", state: "written", issue: null, verdict: null, reason: null },
      { item: "i2", region: "r2", text: null, state: "uncertain", issue: "multiple-marks", verdict: null, reason: null },
    ] });
    expect(first).toMatchObject({ result: "right", readAnswerText: "20,000" });
    expect(second).toMatchObject({ state: "pending", result: null, issue: "multiple-marks" });
  });

  it("includes a labeled numeric close-up alongside the whole page on the first read", async () => {
    const pageSize = { width: 400, height: 300 };
    const f = { ...tickFrame("photo-a"), contentBounds: { x: 0, y: 0, ...pageSize } };
    const image = await sharp({ create: { ...pageSize, channels: 3, background: "white" } }).jpeg().toBuffer();
    const store = Object.assign(new Store(f), { image: async () => image, cropReach: zoomScanAnswerReach });
    const requests: AiJsonRequest[] = [];
    expect(await run(store, "photo-a", client(tickOutput("+", "66"), requests))).toBe("finished");
    const [read] = requests;
    expect(read.system).toContain("Check the close-up");
    expect(read.content.slice(0, 3)).toEqual([markingRequest(f, image).content[0],
      { type: "image", mediaType: "image/jpeg", data: image },
      { type: "text", text: "Close-up of item i1, region r1-2" }]);
    expect(read.content).toHaveLength(4);
    const crop = read.content[3];
    if (crop.type !== "image") throw new Error("expected numeric close-up");
    expect(await sharp(crop.data).metadata()).toMatchObject({ width: 325, height: 125 });
  });

  it("adds a labeled, 2.5× reach crop only for the requested written region on a second look", async () => {
    const pageSize = { width: 400, height: 300 };
    const f = { ...tickFrame(), contentBounds: { x: 0, y: 0, ...pageSize } };
    const image = await sharp({ create: { ...pageSize, channels: 3, background: "white" } }).jpeg().toBuffer();
    const read = await markingSecondLookRequest(f, image, [f.questions[0].package!.id], zoomScanAnswerReach);
    expect(read.content.slice(0, 3)).toEqual([markingRequest(f, image).content[0],
      { type: "image", mediaType: "image/jpeg", data: image },
      { type: "text", text: "Zoomed reach for item i1, region r1-2:" }]);
    expect(read.content).toHaveLength(4);
    const crop = read.content[3];
    if (crop.type !== "image") throw new Error("expected zoomed crop");
    expect(await sharp(crop.data).metadata()).toMatchObject({ width: 325, height: 125 });
  });

  it("still sends the whole page and other close-ups if one region cannot be cropped", async () => {
    const f = { ...frame(), contentBounds: { x: 0, y: 0, width: 400, height: 300 } };
    const pageImage = new Uint8Array([1]), closeup = new Uint8Array([2]);
    const zoom = vi.fn().mockRejectedValueOnce(new Error("failed crop")).mockResolvedValue(closeup);
    const result = await markingSecondLookRequest(f, pageImage, f.questions.map(q => q.package!.id), zoom);
    expect(result.content.filter(p => p.type === "image").map(p => p.data)).toEqual([pageImage, closeup, closeup]);
  });
  it.each([
    { name: "whole number", make: () => frame("photo-a", [7]) },
    { name: "fraction", make: () => numericFrame({ type: "fraction", numerator: 1, denominator: 9 }, "'1/9'") },
    { name: "decimal", make: () => numericFrame({ type: "number", value: 6.1 }, "6.1") },
    { name: "words", make: wordsFrame },
    { name: "circle", make: circleFrame },
    { name: "tick and number", make: tickFrame },
    { name: "shown work", make: showWorkFrame },
    { name: "spot the error", make: spotFrame },
  ])("accepts schema-valid null and empty blank text for $name", ({ make }) => {
    const f = make();
    const part = markingRequest(f, new Uint8Array()).content.find(p => p.type === "text")!;
    if (part.type !== "text") throw new Error("text request required");
    const items = JSON.parse(part.text).items as { item: string; region: string }[];
    const normalized: Observation[] = [];
    for (const text of [null, ""]) {
      const response = { readings: items.map(a => ({ item: a.item, region: a.region, state: "blank", text, issue: null, verdict: null, reason: null })) };
      expect(validMarkingOutput(f, response)).toBe(true);
      const [o] = readMarkingOutput(f, response);
      expect(o).toMatchObject({ state: "scored", result: "blank", certainty: "certain", issue: null, readAnswerText: "" });
      expect(o.regions.every(r => r.result === "blank" && r.text === "" && r.issue === null)).toBe(true);
      expect(observationProblem(o)).toBeNull();
      normalized.push(o);
    }
    expect(normalized[0]).toEqual(normalized[1]);
  });
  it.each([
    { text: "7", issue: null }, { text: " ", issue: null },
    { text: null, issue: "blurry" }, { text: "", issue: "unreadable" },
    { text: null, issue: "cut-off" }, { text: null, issue: "missing" },
    { text: undefined, issue: null }, { text: false, issue: null },
    { text: null, issue: undefined }, { text: "x".repeat(201), issue: null },
  ])("keeps contradictory or malformed blank text pending: %j", fields => {
    const [o] = readMarkingOutput(frame("photo-a", [7]), { readings: [{ item: "i1", region: "r1", state: "blank", ...fields }] });
    expect(o).toMatchObject({ state: "pending", result: null, certainty: "uncertain" });
    expect(observationProblem(o)).toBeNull();
  });
  it("zero, wrong, blank and uncertainty remain distinct and code owns the score", () => {
    const f = frame();
    expect(readMarkingOutput(f, output(["0", "56", ""])).map((o) => o.result)).toEqual(["right", "wrong", "blank"]);
    const malicious = output(["11", "12", null]);
    Object.assign(malicious.readings[0], { result: "right", answer: 11, identity: "another-family", mastery: true });
    expect(readMarkingOutput(f, malicious).map((o) => [o.state, o.result])).toEqual([["scored", "wrong"], ["scored", "right"], ["pending", null]]);
  });
  it.each([null, {}, { readings: [{ item: "i1", region: "r1", state: "blank", text: null }] }, output(["crossed out", null]), { readings: [...output(["0"]).readings, ...output(["0"]).readings] }])("malformed, missing, duplicate or crossed-out reading cannot invent a score: %j", (bad) => {
    expect(readMarkingOutput(frame(), bad).every((o) => o.result === null)).toBe(true);
  });
  it("request contains one whole image and measured aliases without identity, keys, examples or text", async () => {
    const requests: AiJsonRequest[] = [], s = new Store(frame());
    expect(await run(s, "photo-a", client(output(["0", "56", ""]), requests))).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(requests[0].content.filter((p) => p.type === "image")).toEqual([{ type: "image", mediaType: "image/jpeg", data: new Uint8Array([1, 2, 3]) }]);
    const text = requests[0].content.filter((p) => p.type === "text").map((p) => p.text).join("");
    for (const privateText of [P, C, W, "private-item", "private-region", "EXAMPLE", "12", "photo-a"]) expect(text).not.toContain(privateText);
    expect(JSON.parse(text).items[0]).toEqual({ item: "i1", region: "r1", box: { x: 10, y: 30, width: 20, height: 30 }, kind: "number" });
    expect(s.events.every((e) => e.timeMs === null)).toBe(true);
  });
  // These fixtures exercise the request and returned readings, not image recognition.
  it.each([
    { evidence: "visible readable empty box", state: "blank", text: "", issue: null, result: "blank", reason: "Blank", rule: /entire answer box, method area or choice area is plainly visible, readable and empty/ },
    { evidence: "unreadable symbol", state: "uncertain", text: null, issue: "unreadable", result: null, reason: "We cannot read this answer.", rule: /Not being able to read a symbol does not make an area blank/ },
    { evidence: "blurred marks", state: "uncertain", text: null, issue: "blurry", result: null, reason: "The photo is blurry here.", rule: /If blur could hide writing or marks, report uncertain with issue blurry/ },
    { evidence: "dark answer", state: "uncertain", text: null, issue: "unreadable", result: null, reason: "We cannot read this answer.", rule: /If darkness, shadow or another obstruction prevents reading visible ink, report uncertain with issue unreadable/ },
    { evidence: "shadowed answer", state: "uncertain", text: null, issue: "unreadable", result: null, reason: "We cannot read this answer.", rule: /If darkness, shadow or another obstruction prevents reading visible ink, report uncertain with issue unreadable/ },
    { evidence: "cut-off answer", state: "uncertain", text: null, issue: "cut-off", result: null, reason: "Part of this answer is cut off.", rule: /Use cut-off only when the photo edge, a fold or something covering the page hides part of the answer/ },
    { evidence: "covered answer", state: "uncertain", text: null, issue: "unreadable", result: null, reason: "We cannot read this answer.", rule: /If darkness, shadow or another obstruction prevents reading visible ink, report uncertain with issue unreadable/ },
    { evidence: "missing answer evidence", state: "uncertain", text: null, issue: "missing", result: null, reason: "Part of this answer was not read.", rule: /missing evidence is uncertain with issue missing/ },
    { evidence: "readable written right answer", state: "written", text: "7", issue: null, result: "right", reason: "Right", rule: /transcribe the handwritten number with every digit, sign and decimal point/ },
    { evidence: "readable written wrong answer", state: "written", text: "8", issue: null, result: "wrong", reason: "Wrong", rule: /Never solve a question/ },
  ] as const)("delivers the shared rule and preserves the returned reading for $evidence", async fixture => {
    // A blank needs a written answer beside it: a page whose every answer is blank is unfinished and gets no marks.
    const blank = fixture.result === "blank";
    const f = frame("photo-a", blank ? [7, 4] : [7]), s = new Store(f), requests: AiJsonRequest[] = [];
    const response = { readings: [{ item: "i1", region: "r1", state: fixture.state, text: fixture.text, issue: fixture.issue, verdict: null, reason: null },
      ...blank ? [{ item: "i2", region: "r2", state: "written", text: "4", issue: null, verdict: null, reason: null }] : []] };
    expect(validMarkingOutput(f, response)).toBe(true);
    expect(await run(s, f.photo, client(response, requests))).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual(markingRequest(f, new Uint8Array([1, 2, 3])));
    expect(requests[0].system).toMatch(fixture.rule);
    const [mark] = await s.effective(P, C);
    expect(mark.observation).toMatchObject({ state: fixture.result === null ? "pending" : "scored", result: fixture.result, issue: fixture.issue, readAnswerText: fixture.text });
    expect(observationProblem(mark.observation)).toBeNull();
    // The reason stays; our team checks every unsure item, and a bad photo may also be sent again (#715).
    expect(markingPageView([mark]).items[0].label).toBe(fixture.result !== null ? fixture.reason
      : PHOTO_ISSUES.includes(fixture.issue) ? `Our team is checking this answer. ${fixture.reason}` : "Our team is checking this answer.");
    if (fixture.result === null) expect(s.events).toHaveLength(0);
  });
  it.each([frame, tickFrame, circleFrame])("uses one versioned empty-area rule for number, tick and circle requests", makeFrame => {
    const request = markingRequest(makeFrame(), new Uint8Array([1, 2, 3]));
    expect(MARKING_PROMPT_VERSION).toBe("whole-page-scalar-readings-v13");
    expect(request.system).toMatch(/Blank requires positive visual evidence/);
    expect(request.system).toMatch(/Check for faint writing or marks before reporting blank with empty text/);
    expect(request.system).toMatch(/Never report blank for these conditions/);
  });
  it.each(["blurry", "unreadable", "cut-off", "missing"] as const)("keeps a contradictory blank with issue %s pending", issue => {
    const [o] = readMarkingOutput(frame("photo-a", [7]), { readings: [{ item: "i1", region: "r1", state: "blank", text: "", issue }] });
    expect(o).toMatchObject({ state: "pending", result: null, issue, certainty: "uncertain" });
  });
  it("missing key and unverified prices dispatch nothing and preserve pending photos", async () => {
    const s = new Store(frame()); expect(await run(s, "photo-a", () => null)).toBe("off"); expect(s.spend.size).toBe(0); expect(s.imageReads).toBe(0);
    s.clock += 181_000; s.prices.clear(); const requests: AiJsonRequest[] = [];
    expect(await run(s, "photo-a", client(output(["0"]), requests))).toBe("price-unverified"); expect(requests).toHaveLength(0); expect(s.events).toHaveLength(0);
  });
  it("oversized, duplicate and cross-family expected sets fail before admission", async () => {
    for (const kind of ["oversized", "duplicate", "ownership"]) {
      const f = frame();
      if (kind === "oversized") f.questions = Array.from({ length: 201 }, () => f.questions[0]);
      if (kind === "duplicate") f.questions[1].package!.id = f.questions[0].package!.id;
      if (kind === "ownership") f.parentId = "another-family";
      const s = new Store(f), requests: AiJsonRequest[] = [];
      expect(await run(s, f.photo, client(output(["0"]), requests))).toBe("unavailable");
      expect(s.jobs.size).toBe(0); expect(requests).toHaveLength(0);
    }
  });
  it("an unready or legacy photo never reaches client admission", async () => { const f = frame(); f.ready = false; const s = new Store(f); expect(await run(s, f.photo, client(output(["0"])))).toBe("unavailable"); expect(s.jobs.size).toBe(0); });
});

describe("S6 choice and number on one canonical item", () => {
  it.each([
    ["+", "66", "right"], ["+", "65", "wrong"], ["−", "66", "wrong"], ["", "", "blank"],
    ["+", "", null], ["", "66", null], [null, "66", null], ["+ and −", "66", null],
    ["unknown choice", "66", null], ["+", "maybe 66", null], ["+", "65 + 1", null],
    ["+", "66.0000000000000001", null], ["+", "65.9999999999999999", null],
    [null, "65", "wrong"], ["−", null, "wrong"],
  ])("choice %j and number %j yield only the item result %j", (choice, number, result) => {
    const f = tickFrame();
    const observations = readMarkingOutput(f, tickOutput(choice, number));
    expect(observations).toHaveLength(1);
    const o = observations[0];
    expect(o.result).toBe(result);
    expect(o.state).toBe(result === null ? "pending" : "scored");
    expect(o.regions.map(r => r.regionId)).toEqual(["operation", "answer"]);
    expect(observationProblem(o)).toBeNull();
    const view = markingPageView([{ expected: expectedItems(f)[0], observation: o, originalEvent: null, eventId: null, at: "2026-11-06T00:00:00Z", model: null, prompt: null }]);
    expect(view.completion).toMatchObject({ total: 1, finished: result === null ? 0 : 1 });
    if (result === null) expect(view.items[0].label).not.toBe("Please check this answer");
  });

  it("keeps malformed or repeated region readings pending instead of inventing a right item", () => {
    for (const bad of [
      { readings: [tickOutput("+", "66").readings[0]] },
      { readings: [...tickOutput("+", "66").readings, tickOutput("+", "66").readings[0]] },
      { readings: [{ ...tickOutput("+", "66").readings[0], region: "another-region" }, tickOutput("+", "66").readings[1]] },
    ]) {
      const o = readMarkingOutput(tickFrame(), bad)[0];
      expect(o.result).toBeNull();
      expect(o.state).toBe("pending");
      expect(observationProblem(o)).toBeNull();
    }
  });

  it("reads the whole page once, publishes one event and preserves a finalized original on retake", async () => {
    const f = tickFrame(), retake = tickFrame("tick-retake"), s = new Store(f, retake), requests: AiJsonRequest[] = [];
    expect(await run(s, f.photo, client(tickOutput("+", "66"), requests))).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(requests[0].content.filter(p => p.type === "image")).toHaveLength(1);
    const items = JSON.parse((requests[0].content[0] as { text: string }).text).items;
    expect(items.map((r: { item: string; region: string }) => [r.item, r.region])).toEqual([["i1", "r1"], ["i1", "r1-2"]]);
    expect(JSON.stringify(items)).not.toContain('"answer"');
    expect(s.events).toHaveLength(1);
    expect(markingPageView(await s.effective(P, C)).completion).toMatchObject({ status: "complete", finished: 1 });
    expect(await run(s, retake.photo, client(tickOutput("−", "65"), requests))).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(s.events).toHaveLength(1);
    expect((await s.effective(P, C))[0].observation.result).toBe("right");
  });

  it("serializes two devices and fills a pending choice-and-number item only once", async () => {
    const a = tickFrame(), b = tickFrame("tick-device-b"), s = new Store(a, b);
    const held = deferred<unknown>(), started = deferred<void>(), requests: AiJsonRequest[] = [];
    const first = run(s, a.photo, client(async () => { started.resolve(); return held.promise; }, requests));
    await started.promise;
    expect(await run(s, b.photo, client(tickOutput("+", "66"), requests))).toBe("busy");
    held.resolve(tickOutput("+", null));
    expect(await first).toBe("finished");
    expect(s.events).toHaveLength(0);
    expect(await run(s, b.photo, client(tickOutput("+", "66"), requests))).toBe("finished");
    expect(s.events).toHaveLength(1);
    expect(requests).toHaveLength(2);
    expect((await s.effective(P, C))[0].observation.regions).toHaveLength(2);
  });

  it("keeps a parent change when the first two-region response arrives late", async () => {
    const f = tickFrame(), s = new Store(f), held = deferred<unknown>(), started = deferred<void>();
    const first = run(s, f.photo, client(async () => { started.resolve(); return held.promise; }));
    await started.promise;
    const m = [...s.items.values()][0];
    m.observation = { ...m.observation, state: "parent-checked", method: "parent", result: "wrong", actor: "parent", resultVersion: 2 };
    held.resolve(tickOutput("+", "66"));
    expect(await first).toBe("finished");
    expect(m.observation).toMatchObject({ result: "wrong", actor: "parent", resultVersion: 2 });
    expect(s.events).toHaveLength(0);
  });
});

describe("S7k circle answers", () => {
  it.each([["true", "right"], ["false", "wrong"], ["", "blank"], [null, null], ["true and false", null], ["unknown", null]])("reads %j as %j from the frozen circle rule", (text, result) => {
    const o = readMarkingOutput(circleFrame(), output([text]))[0];
    expect(o.result).toBe(result);
    expect(o.state).toBe(result === null ? "pending" : "scored");
    expect(o.regions.map(r => r.regionId)).toEqual(["pick"]);
    expect(observationProblem(o)).toBeNull();
  });

  it("finishes a circle page and provides its own review crop without a numeric answer key", async () => {
    const f = circleFrame(), s = new Store(f), requests: AiJsonRequest[] = [];
    expect(await run(s, f.photo, client(output(["true"]), requests))).toBe("finished");
    expect(markingPageView(await s.effective(P, C)).completion).toMatchObject({ status: "complete", finished: 1 });
    expect(s.events).toHaveLength(1);
    expect(cropPlan(f.questions)).toMatchObject({ crops: [{ number: 1, regionId: "pick" }], notSupported: [] });
    const items = JSON.parse((requests[0].content[0] as { text: string }).text).items;
    expect(items[0]).toMatchObject({ kind: "choice", mark: "circle", choices: ["true", "false"] });
    expect(items[0]).not.toHaveProperty("answer");
  });
});

describe("S7l show-work final answers", () => {
  it("does not compare a valid alternative equation with one stored example as if each box had a unique answer", () => {
    const f = showWorkFrame(), q = f.questions[0];
    q.package = { ...q.package!, operation: null, answer: null, steps: [], wrongAnswers: [], easierExample: null,
      item: { format: "show-work", scorable: true, parentChecked: false, error: null,
        regions: [{ id: "a", kind: "box", label: null, answer: { type: "number", value: 5 } },
          { id: "b", kind: "box", label: null, answer: { type: "number", value: 7 } }, { id: "work", kind: "work", label: "Work" }],
        checks: [{ kind: "equations", numbers: "whole", different: false, equations: [{ left: { region: "a" }, op: "+", right: { region: "b" }, result: { type: "number", value: 12 } }] }],
      },
    };
    q.regions = [{ id: "a", kind: "box", box: { x: 10, y: 30, width: 40, height: 30 } }, { id: "b", kind: "box", box: { x: 60, y: 30, width: 40, height: 30 } }];
    expect(checkQuestionPackage(q.package)).toMatchObject({ ok: true });
    expect(readMarkingOutput(f, tickOutput("4", "8"))[0]).toMatchObject({ state: "pending", result: null });
  });

  it.each([["66", "right"], ["65", "wrong"], ["", "blank"], [null, null], ["maybe 66", null]])("reads only the final answer %j as %j", (text, result) => {
    const o = readMarkingOutput(showWorkFrame(), output([text]))[0];
    expect(o.result).toBe(result);
    expect(o.regions.map(r => r.regionId)).toEqual(["answer"]);
    expect(o.evidence).toEqual({ photoRevision: "show-work-photo" });
    expect(observationProblem(o)).toBeNull();
  });

  it("keeps working as photo evidence without scoring it or using it to fill an empty final answer", async () => {
    const f = showWorkFrame(), s = new Store(f), requests: AiJsonRequest[] = [];
    const response = { readings: [...output([""]).readings, { item: "i1", region: "work", text: "66", state: "written" }] };
    // Working is never an answer: the page's only final answer is empty, so the page is unfinished and gets no mark.
    expect(await run(s, f.photo, client(response, requests))).toBe("unfinished");
    const marks = await s.effective(P, C);
    expect(marks[0].observation).toMatchObject({ state: "pending", result: null });
    expect(markingPageView(marks).completion.status).not.toBe("complete");
    expect(s.events).toHaveLength(0);
    const items = JSON.parse((requests[0].content[0] as { text: string }).text).items;
    expect(items).toEqual([{ item: "i1", region: "r1", kind: "number", box: f.questions[0].regions![0].box }]);
    expect(cropPlan(f.questions).notSupported).toEqual([]);
  });
});

describe("S7m spot-the-error answers", () => {
  it.each([["No", "66", "right"], ["Yes", "66", "wrong"], ["No", "65", "wrong"], ["", "", "blank"],
    ["No", "", null], ["", "66", null], [null, "66", null], ["Yes and No", "66", null], ["Yes", null, "wrong"]])("checks the decision %j and correction %j as one %j item", (decision, fix, result) => {
    const o = readMarkingOutput(spotFrame(), tickOutput(decision, fix))[0];
    expect(o.result).toBe(result);
    expect(o.regions.map(r => r.regionId)).toEqual(["right", "fix"]);
    expect(observationProblem(o)).toBeNull();
  });

  it("finishes one item without sending the printed wrong solution as a requested answer", async () => {
    const f = spotFrame(), s = new Store(f), requests: AiJsonRequest[] = [];
    const response = tickOutput("No", "66");
    response.readings.push({ item: "i1", region: "printed-example", text: "56", state: "written" });
    expect(await run(s, f.photo, client(response, requests))).toBe("finished");
    const view = markingPageView(await s.effective(P, C));
    expect(view.completion).toMatchObject({ status: "complete", finished: 1 });
    expect(view.items[0].result).toBe("right");
    expect(s.events).toHaveLength(1);
    const items = JSON.parse((requests[0].content[0] as { text: string }).text).items;
    expect(items.map((r: { region: string }) => r.region)).toEqual(["r1", "r1-2"]);
    expect(JSON.stringify(items)).not.toContain("56");
    expect(cropPlan(f.questions).crops).toHaveLength(1);
  });

  // #921: on real photos every Fix it tick came back "multiple-marks" while its number was read. The tick sits in the
  // same printed row as the Fix it box, and a child's tick runs out of its box over the label. The prompt said what a
  // choice is, never what one tick looks like or that the number beside it is another region.
  it("tells the AI what one tick on a Yes/No box is and that the Fix it number beside it is not a second mark", () => {
    const request = markingRequest(spotFrame(), new Uint8Array([1]));
    const items = JSON.parse((request.content[0] as { text: string }).text).items;
    expect(items.map((i: { region: string; kind: string; mark?: string }) => [i.region, i.kind, i.mark])).toEqual([["r1", "choice", "tick"], ["r1-2", "number", undefined]]);
    expect(MARKING_PROMPT_VERSION).toBe("whole-page-scalar-readings-v13");
    expect(request.system).toMatch(/A tick drawn in or on an option's box marks that option, even when its long stroke runs out of the box over the option's label; that is one mark, not two\./);
    expect(request.system).toMatch(/Handwriting in another requested region, such as a number written in an answer box beside the choices, belongs to that region and is never a mark on the choice\./);
    expect(request.system).toMatch(/Printed boxes, printed labels and printed symbols are never marks\./);
  });

  it("still sends an unclear tick to our team: a mark in both boxes, a reported double mark, or no reading", () => {
    const system = markingRequest(spotFrame(), new Uint8Array([1])).system!;
    expect(system).toMatch(/Multiple, crossed-out or ambiguous marks are uncertain\./);
    expect(system).toMatch(/A mark that reaches into the box of another option is ambiguous\./);
    const doubled = tickOutput(null, "66");
    Object.assign(doubled.readings[0], { issue: "multiple-marks" });
    for (const out of [doubled, tickOutput("Yes and No", "66"), tickOutput("✓ No", "66")]) {
      const o = readMarkingOutput(spotFrame(), out)[0];
      expect(o).toMatchObject({ state: "pending", result: null, certainty: "uncertain" });
      expect(waitsForTeam({ observation: o, model: MARKING_MODEL })).toBe(true);
    }
  });
});

describe("S4 canonical originals and lifecycle", () => {
  it("two devices run concurrently, then a retake resolves only pending items", async () => {
    const s = new Store(frame(), frame("photo-b")), held = deferred<unknown>(), started = deferred<void>(), requests: AiJsonRequest[] = [];
    const first = run(s, "photo-a", client(async () => { started.resolve(); return held.promise; }, requests)); await started.promise;
    const second = run(s, "photo-b", client(output(["9", "8", "9"]), requests));
    expect(await second).toBe("busy"); held.resolve(output(["0", "56", null])); expect(await first).toBe("finished");
    expect(await run(s, "photo-b", client({ readings: [{ item: "i3", region: "r3", state: "written", text: "9" }] }, requests))).toBe("finished");
    expect([...s.items.values()].map((m) => m.observation.result)).toEqual(["right", "wrong", "right"]);
    expect(s.events).toHaveLength(3); expect(new Set(s.events.map((e) => e.key)).size).toBe(3);
    expect(JSON.parse((requests[1].content[0] as { text: string }).text).items.map((a: { item: string }) => a.item)).toEqual(["i3"]);
  });
  it("a parent version change and later finalized result survive a released first-photo response", async () => {
    const s = new Store(frame(), frame("photo-b")), held = deferred<unknown>(), started = deferred<void>();
    const first = run(s, "photo-a", client(async () => { started.resolve(); return held.promise; })); await started.promise;
    const [m] = [...s.items.values()]; m.observation = { ...m.observation, state: "scored", result: "wrong", certainty: "certain", readAnswerText: "8", regions: [{ regionId: "private-region", text: "8", value: "8", certainty: "certain" }], actor: "parent", resultVersion: 2 };
    s.clock += 181_000; expect(await run(s, "photo-b", client(output(["0", "12", "9"])))).toBe("finished");
    held.resolve(output(["0", "56", ""])); expect(await first).toBe("terminal");
    expect([...s.items.values()].map((m) => m.observation.result)).toEqual(["wrong", "right", "right"]); expect(m.observation.actor).toBe("parent");
  });
  it.each(["deleted", "expired", "family-freeze"])("%s during recognition rejects extraction, publication and retries without discarding cost", async (kind) => {
    const s = new Store(frame()), held = deferred<unknown>(), started = deferred<void>(), requests: AiJsonRequest[] = [];
    const running = run(s, "photo-a", client(async () => { started.resolve(); return held.promise; }, requests)); await started.promise;
    if (kind === "family-freeze") s.frozen = true; else s.terminal.add("photo-a");
    held.resolve(output(["0", "12", "9"])); expect(await running).toBe("terminal"); s.clock += 181_000;
    expect(await run(s, "photo-a", client(output(["0"]), requests))).toBe("terminal"); expect(requests).toHaveLength(1); expect(s.events).toHaveLength(0); expect(s.spend.size).toBe(1);
  });
  it("stored extraction is reused after a worker failure with zero further dispatch", async () => {
    const s = new Store(frame()), apply = s.apply.bind(s); let fail = true;
    s.apply = async (...args) => { if (fail) { fail = false; throw new Error("synthetic crash"); } return apply(...args); };
    const requests: AiJsonRequest[] = []; await expect(run(s, "photo-a", client(output(["0", "12", "9"]), requests))).rejects.toThrow("synthetic crash");
    s.clock += 181_000; expect(await run(s, "photo-a", () => null)).toBe("finished"); expect(requests).toHaveLength(1); expect(s.events).toHaveLength(3);
  });
  it("all-unscored is complete without a model; a parent check stays incomplete", async () => {
    const f = frame(); for (const q of f.questions) { q.package!.item = { format: "hands-on", scorable: false, parentChecked: false, checks: [], error: null, regions: [] }; q.teaching!.eligibility = { format: "hands-on", scorable: false, parentChecked: false, mastery: false, reason: "not-scorable" }; }
    const s = new Store(f); expect(await run(s, f.photo, () => { throw Error("must not create client"); })).toBe("finished");
    expect(markingPageView(await s.effective(P, C)).completion.status).toBe("complete"); expect(s.events).toHaveLength(0);
    const memory = memoryChildProfiles({ children: [{ id: C, parentId: P, grade: 2 }] });
    const rebuilt = await rebuildChildProfile(C, { profiles: { ...memory.profiles, marks: async () => ({ revision: 1, items: await s.effective(P, C) }) }, events: memory.events });
    expect(rebuilt).toMatchObject({ built: true, profile: { standards: [], events: { counted: 0 } } });
    f.questions[0].package!.item!.parentChecked = true; f.questions[0].teaching!.eligibility.parentChecked = true;
    const t = new Store(f); await run(t, f.photo, () => null); expect(markingPageView(await t.effective(P, C)).completion).toMatchObject({ status: "incomplete", finished: 2 });
  });
  it("image expiry preserves original readings and effective history; child deletion removes them", async () => {
    const s = new Store(frame()); await run(s, "photo-a", client(output(["0", "56", "9"]))); const before = await s.effective(P, C); s.terminal.add("photo-a");
    expect(await s.effective(P, C)).toEqual(before); expect(before[1].observation.readAnswerText).toBe("56"); expect(await s.effective("other-parent", C)).toEqual([]);
    s.deleted = true; s.items.clear(); s.events = []; expect(await s.effective(P, C)).toEqual([]); expect(s.spend.size).toBe(1);
  });
});

describe("S4 shared budget", () => {
  it("simultaneous family/model reservations at 49.99 admit one, exactly 50 admits none, unknown holds persist and month rolls over", async () => {
    const s = new Store(frame(), frame("photo-b")); s.spend.set("prior", { period: "2026-11", reserved: 49_990_000, charged: 49_990_000 });
    await s.claim({ parent: P, photo: "photo-a" }, "a", frame());
    // A second independent family has a distinct active-job allowance. The real SQL test uses different parents.
    s.jobs.set("photo-b", { token: "b", items: [], extraction: null, until: s.clock + 180_000, dispatches: 0, done: false });
    const results = await Promise.all([s.admit({ parent: P, photo: "photo-a" }, "a", MARKING_MODEL), s.admit({ parent: "other", photo: "photo-b" }, "b", "comparison-model")]);
    expect(results.filter((r) => typeof r === "object")).toHaveLength(1); expect(results.filter((r) => r === "budget")).toHaveLength(1);
    const id = (results.find((r) => typeof r === "object") as { dispatch: string }).dispatch; await s.settle(id, null);
    expect(await s.admit({ parent: P, photo: "photo-a" }, "a", MARKING_MODEL)).toBe("budget");
    s.clock = Date.parse("2026-12-01T00:00:00Z"); s.jobs.get("photo-a")!.until = s.clock + 180_000;
    expect(await s.admit({ parent: P, photo: "photo-a" }, "a", MARKING_MODEL)).toHaveProperty("dispatch");
    await s.settle(id, 2000); expect(s.spend.get(id)!.period).toBe("2026-11"); expect(s.spend.get(id)!.charged).toBe(2000);
  });
  it("transport retries and job restarts share two dispatches, with both unknown holds retained", async () => {
    const s = new Store(frame()), requests: AiJsonRequest[] = [];
    const twice: MarkingClientFactory = (before) => ({ client: { model: MARKING_MODEL, async json(r) { await before(); requests.push(r); await before(); requests.push(r); throw new Error("lost response"); } }, costMicros: () => null });
    expect(await run(s, "photo-a", twice)).toBe("pending"); s.clock += 181_000;
    const already = [...s.items.values()][0];
    already.observation = { ...already.observation, state: "scored", certainty: "certain", result: "right", resultVersion: 2 };
    already.model = MARKING_MODEL;
    const before = structuredClone(already);
    expect(await run(s, "photo-a", client(output(["0"]), requests))).toBe("attempts"); expect(requests).toHaveLength(2); expect(s.spend.size).toBe(2);
    expect(s.jobs.get("photo-a")!.done).toBe(true);
    expect(already).toEqual(before);
    const marks = await s.effective(P, C), waiting = s.teamQueue();
    expect(waiting).toHaveLength(2);
    expect(waiting[0].observation).toMatchObject({ certainty: "uncertain", issue: "read-failed", result: null, resultVersion: 2 });
    expect(observationProblem(waiting[0].observation)).toBeNull();
    expect(markingPageView(marks).items[1].label).toBe("Our team is checking this answer.");
    expect(markingPageView(marks).counts.teamChecks).toBe(2);
    expect(s.events).toEqual([]);
    const item = waiting[0];
    expect(s.teamMark(itemKey(item.expected.identity), item.observation.resultVersion, "wrong")).toBe(true);
    expect(s.items.get(itemKey(item.expected.identity))!.observation).toMatchObject({ state: "parent-checked", actor: "admin", result: "wrong", resultVersion: 3 });
  });
});

it("binds an exhausted retake to the retake for a team mark and its resolution", async () => {
  const a = frame("photo-a", [0]), b = structuredClone(a); b.photo = "photo-b";
  const s = new Store(a, b);
  const failing: MarkingClientFactory = before => ({ client: { model: MARKING_MODEL, async json() {
    await before(); await before(); throw new Error("lost responses");
  } }, costMicros: () => null });
  async function exhaust(photo: string) {
    expect(await run(s, photo, failing)).toBe("pending");
    expect(await run(s, photo, client(output(["0"])))).toBe("attempts");
  }
  await exhaust(a.photo);
  const key = itemKey(expectedItems(a)[0].identity), item = s.items.get(key)!;
  expect(item.observation.evidence?.photoRevision).toBe(a.photo);
  s.pendingReceipts.set(key, { photo: b.photo, version: item.observation.resultVersion });
  await exhaust(b.photo);
  expect(s.teamQueue()).toHaveLength(1);
  expect(item.observation).toMatchObject({ evidence: { photoRevision: b.photo }, issue: "read-failed", resultVersion: 3 });
  expect(s.owners.has(key)).toBe(false);
  expect(s.teamMark(key, item.observation.resultVersion, "right")).toBe(true);
  expect(s.teamEvents).toEqual([{ evidence: { kind: "scan", id: b.photo } }]);
  expect(s.progressResolutions).toEqual([{ photo: b.photo, item: key }]);
});

it("effective projection replaces append-only originals; Try first and parent explanations enter neither facts nor skill denominator", async () => {
  const f = frame(); f.questions[0].teaching!.practiceType = "try-first";
  f.questions[2].package!.item = { format: "written-reason", scorable: false, parentChecked: true, checks: [], error: null, regions: [] };
  f.questions[2].teaching!.eligibility = { format: "written-reason", scorable: false, parentChecked: true, mastery: false, reason: "parent-checked" };
  const s = new Store(f); await run(s, "photo-a", client(output(["0", "56", "9"])));
  const marks = await s.effective(P, C); expect(s.events).toHaveLength(1); expect(effectiveSkillMarks(marks)).toHaveLength(1);
  const original = s.events[0]; marks[1].observation = { ...marks[1].observation, result: "right", actor: "parent", resultVersion: 3 };
  expect(effectiveMarkingEvents(s.events, marks).map((e) => e.result)).toEqual(["right"]); expect(original.result).toBe("wrong");
  const memory = memoryChildProfiles({ children: [{ id: C, parentId: P, grade: 2 }] });
  const events = { ...memory.events, range: async () => s.events };
  const profiles = { ...memory.profiles, marks: async () => ({ revision: 3, items: marks }) };
  const rebuilt = await rebuildChildProfile(C, { profiles, events });
  expect(rebuilt.built && rebuilt.profile.standards[0]).toMatchObject({ correct: 1, total: 1 });
  expect(markingEvent(marks[0].expected, marks[0].observation).publish).toBe(false);
});

describe("#912: a question the photo's edge cuts off", () => {
  it("is never read from the photo: whatever the model says, it waits for our team as cut off", () => {
    // The straightened page shows white paper where a cut-off answer was. Disproved if a model reading of it, blank or
    // written, right or wrong, becomes a mark, or if the questions in the photo are not marked as before.
    const f: MarkingFrame = { ...frame(), cutOff: [2] };
    for (const text of ["", "12", "7", null]) {
      const o = readMarkingOutput(f, output(["0", text, "9"]));
      expect(o[1], `model read ${JSON.stringify(text)}`).toMatchObject({ state: "pending", result: null, issue: "cut-off", certainty: "uncertain" });
      expect(o.map((x) => observationProblem(x))).toEqual([null, null, null]);
      expect([o[0].result, o[2].result]).toEqual(["right", "right"]);
      const mark: EffectiveMark = { expected: expectedItems(f)[1], observation: o[1], originalEvent: null, eventId: null, at: "2026-11-13T12:00:00Z", model: MARKING_MODEL, prompt: MARKING_PROMPT_VERSION };
      expect(waitsForTeam(mark)).toBe(true);
      expect(markingPageView([mark]).items[0].label).toBe("Our team is checking this answer. Part of this answer is cut off.");
    }
    // Control: the same reading without the cut is marked.
    expect(readMarkingOutput(frame(), output(["0", "12", "9"]))[1]).toMatchObject({ state: "scored", result: "right" });
  });

  it("leaves covered answers to the team and excludes them from the model request", async () => {
    const f: MarkingFrame = { ...frame(), held: new Map([[2, "covered"]]) };
    const store = new Store(f);
    const sent: AiJsonRequest[] = [];
    expect(await runScanMarking(store, { parent: P, photo: f.photo }, "held", client(output(["0", "12", "9"]), sent), () => new Date(store.clock).toISOString())).toBe("finished");
    const part = sent[0].content.find((p) => p.type === "text");
    expect(part && JSON.parse(part.text).items.map((i: { item: string }) => i.item)).toEqual(["i1", "i3"]);
    expect([...store.items.values()].map((m) => m.observation.result)).toEqual(["right", null, "right"]);
    const covered = [...store.items.values()][1];
    expect(covered.observation).toMatchObject({ state: "pending", issue: "covered" });
    expect(waitsForTeam(covered)).toBe(true);
  });

  it("queues a held question even when an AI client is unavailable", async () => {
    const f: MarkingFrame = { ...frame(), held: new Map([[2, "covered"]]) };
    const store = new Store(f);
    expect(await runScanMarking(store, { parent: P, photo: f.photo }, "held", () => null, () => new Date(store.clock).toISOString())).toBe("off");
    const waiting = [...store.items.values()].filter(waitsForTeam);
    expect(waiting.map((m) => [m.expected.number, m.observation.issue])).toEqual([[2, "covered"]]);
  });

  it("routes every question of an unplaceable page to the team without AI", async () => {
    const f: MarkingFrame = { ...frame(), review: true };
    const store = new Store(f);
    const makeClient = vi.fn(() => null);
    expect(await runScanMarking(store, { parent: P, photo: f.photo }, "held", makeClient, () => new Date(store.clock).toISOString())).toBe("finished");
    expect(makeClient).not.toHaveBeenCalled();
    expect([...store.items.values()].map((m) => m.observation.issue)).toEqual(["page-fit", "page-fit", "page-fit"]);
    expect([...store.items.values()].every(waitsForTeam)).toBe(true);
  });

  it("cuts every region of a two-part item", () => {
    const f: MarkingFrame = { ...tickFrame(), cutOff: [1] };
    const o = readMarkingOutput(f, tickOutput("+", "66"))[0];
    expect(o).toMatchObject({ state: "pending", result: null, issue: "cut-off" });
    expect(o.regions?.map((r) => r.issue)).toEqual(["cut-off", "cut-off"]);
    expect(readMarkingOutput(tickFrame(), tickOutput("+", "66"))[0]).toMatchObject({ state: "scored", result: "right" });
  });
});

describe("the second look: unsure answers are read once more by the escalation model (decision 2026-11-13)", () => {
  const f = () => frame("photo-esc", [0, 12, 9]);
  const second = (text: string | null) => ({ readings: [{ item: "i2", region: "r2", text, state: text === null ? "uncertain" : text === "" ? "blank" : "written", issue: text === null ? "unreadable" : null, verdict: null, reason: null }] });
  const withOpus = (s: Store) => { s.prices.set(MARKING_ESCALATION_MODEL, 20_000); return s; };
  const go = (s: Store, first: MarkingClientFactory, escalate?: MarkingClientFactory) => runScanMarking(s, { parent: P, photo: "photo-esc" }, "photo-esc", first, () => new Date(s.clock).toISOString(), { escalate });
  const item = (s: Store, n: number) => [...s.items.values()].find((m) => m.expected.number === n)!.observation;

  it.each(["clean", "unconfirmed", "settlement-error", "unknown"] as const)("classifies a second-look failure only after settlement: %s", async kind => {
    const observer = vi.fn<(event: ProductEvent) => void>(); setProductObserver(observer);
    const s = withOpus(new Store(f()));
    s.refuseClean = kind === "unconfirmed";
    if (kind === "settlement-error") s.settleFails.add("d1");
    const escalation: MarkingClientFactory = before => ({
      client: { model: MARKING_ESCALATION_MODEL, async json() { await before(); throw Error("PRIVATE provider diagnostic"); } },
      costMicros: () => null,
      failure: () => kind === "unknown" ? null : rateLimit(60_000),
    });
    expect(await go(s, client(output(["0", null, "9"])), escalation)).toBe("finished");
    expect(item(s, 2)).toMatchObject({ state: "pending", result: null });
    const codes = observer.mock.calls.map(([event]) => event.code);
    expect(codes.filter(code => code === "scan.marking_failed")).toHaveLength(kind === "clean" ? 0 : 1);
    expect(codes.filter(code => code === "scan.marking_deferred")).toHaveLength(kind === "clean" ? 1 : 0);
    expect(codes).toContain("scan.marking_team_pending");
    expect(s.settles).toEqual(["d0", "d1"]);
    expect(JSON.stringify(observer.mock.calls)).not.toContain("PRIVATE");
  });

  it("sends only the unsure items, with the second-look rule, and its certain mark stands", async () => {
    const s = withOpus(new Store(f())), asked: AiJsonRequest[] = [];
    expect(await go(s, client(output(["0", null, "9"])), client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(asked).toHaveLength(1);
    const part = asked[0].content.find((c) => c.type === "text")!;
    if (part.type !== "text") throw new Error("text request required");
    expect((JSON.parse(part.text).items as { item: string }[]).map((i) => i.item)).toEqual(["i2"]);
    expect(asked[0].system).toContain("second look");
    expect([1, 2, 3].map((n) => item(s, n).result)).toEqual(["right", "right", "right"]);
    expect(s.roles).toEqual([{ model: MARKING_MODEL }, { model: MARKING_ESCALATION_MODEL, role: "escalation" }]);
    expect(s.escalations.at(-1)).toEqual({ model: MARKING_ESCALATION_MODEL, prompt: MARKING_ESCALATION_PROMPT_VERSION, items: [expectedItems(f())[1].identity.itemId] });
    // Both dispatches settled once, each with its own cost.
    expect(s.settles).toEqual(["d0", "d1"]);
    expect([...s.spend.values()].map((x) => x.charged)).toEqual([null, 3_000]);
  });

  it.each([
    { first: "12", opus: "12", expected: "right" },
    { first: "13", opus: "13", expected: "wrong" },
    { first: "12", opus: "13", expected: null },
    { first: "13", opus: "14", expected: null },
    { first: "12", opus: "", expected: null },
    { first: "12", opus: null, expected: null },
  ])("requires the second look to confirm an overwritten value: $first / $opus", async ({ first, opus, expected }) => {
    const s = withOpus(new Store(f())), asked: AiJsonRequest[] = [];
    const extraction = { readings: output(["0", first, "9"]).readings.map((r, index) =>
      ({ ...r, issue: index === 1 ? "overwritten" : null, verdict: null, reason: null })) };
    expect(validMarkingOutput(f(), extraction)).toBe(true);
    expect(readMarkingOutput(f(), extraction)[1]).toMatchObject({
      state: "pending", result: null, certainty: "uncertain", issue: "overwritten", readAnswerText: first,
    });
    const reread = opus === null ? { readings: [] } : second(opus);
    expect(await go(s, client(extraction), client(reread, asked, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(asked).toHaveLength(1);
    expect(item(s, 2)).toMatchObject({ state: expected === null ? "pending" : "scored", result: expected });
    expect(waitsForTeam([...s.items.values()][1])).toBe(expected === null);
  });

  it("sends an overwrite to review if the second look fails or is disabled", async () => {
    const extraction = output(["0", "12", "9"]);
    Object.assign(extraction.readings[1], { issue: "overwritten" });
    const failed = client(async () => { throw Error("provider down"); }, [], null, MARKING_ESCALATION_MODEL);
    for (const escalate of [failed, undefined]) {
      const s = withOpus(new Store(f()));
      expect(await go(s, client(extraction), escalate)).toBe("finished");
      expect(item(s, 2)).toMatchObject({ state: "pending", result: null, certainty: "uncertain", issue: "overwritten" });
      expect(s.escalations.at(-1)).toBeNull();
    }
  });

  it("won't score an overwrite first detected by Opus without a usable matching Sonnet reading", async () => {
    const s = withOpus(new Store(f()));
    const correction = second("12");
    Object.assign(correction.readings[0], { issue: "overwritten" });
    expect(await go(s, client(output(["0", null, "9"])), client(correction, [], 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(s, 2)).toMatchObject({ state: "pending", result: null });
  });

  it("scores visible print-through-only boxes as blank without a second look", async () => {
    const s = withOpus(new Store(f())), first: AiJsonRequest[] = [], asked: AiJsonRequest[] = [];
    expect(await go(s, client(output(["0", "", "9"]), first), client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(first[0].system).toContain("print-through");
    expect(item(s, 2)).toMatchObject({ state: "scored", result: "blank", certainty: "certain" });
    expect(asked).toHaveLength(0);
  });

  it("tells the reader that pale print-through or a shadow in an empty box is blank, and that faint real ink never is", async () => {
    const first: AiJsonRequest[] = [];
    await go(withOpus(new Store(f())), client(output(["0", "", "9"]), first));
    const system = first[0].system!;
    expect(system).toMatch(/mirrored or pale printed glyphs, boxes, lines or fractions, is printed text/);
    expect(system).toMatch(/A soft shadow edge or uneven lighting across a box is not ink/);
    expect(system).toMatch(/has only print-through or shadow, return blank with empty text and null issue/);
    expect(system).toMatch(/Faint or partial pencil or pen strokes on this side are handwriting, never blank/);
    expect(system).toMatch(/only when handwriting is present but cannot be read/);
  });

  it("does not turn faint or unreadable ink into blank (synthetic readings)", async () => {
    const faint = withOpus(new Store(f()));
    expect(await go(faint, client(output(["0", "7", "9"])), client(second("7"), [], 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(faint, 2)).toMatchObject({ readAnswerText: "7", state: "scored" });
    expect(item(faint, 2).result).not.toBe("blank");
    const unreadable = withOpus(new Store(f()));
    const reading = output(["0", null, "9"]);
    Object.assign(reading.readings[1], { issue: "unreadable" });
    expect(await go(unreadable, client(reading), client(second(null), [], 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(unreadable, 2)).toMatchObject({ state: "pending", result: null, issue: "unreadable" });
  });

  it("preserves overwrite review and stops the recovery run when Opus hits the credit cooldown", async () => {
    const s = withOpus(new Store(f())), backoff = vi.fn();
    const extraction = output(["0", "12", "9"]);
    Object.assign(extraction.readings[1], { issue: "overwritten" });
    const escalate = markingEscalationClient({ SCAN_MARKING_OPENROUTER_API_KEY: "synthetic", SCAN_MARKING_ESCALATION: "on" },
      async () => Response.json(inFlightCreditError, { status: 402 }));
    expect(await runScanMarking(s, { parent: P, photo: f().photo }, "opus-credit", client(extraction),
      () => new Date(s.clock).toISOString(), { escalate, onRateLimit: backoff })).toBe("finished");
    expect(item(s, 2)).toMatchObject({ state: "pending", issue: "overwritten", result: null });
    expect(backoff).toHaveBeenCalledExactlyOnceWith(150_000);
    expect([...s.spend.values()].at(-1)).toMatchObject({ charged: 0, clean: "credit-limit" });
  });

  it("keeps the first read when the second look is unsure too, or blank where the first saw nothing readable", async () => {
    const s = withOpus(new Store(f()));
    expect(await go(s, client(output(["0", null, "9"])), client(second(null), [], 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(s, 2)).toMatchObject({ state: "pending", result: null });
    expect(s.escalations.at(-1)).toBeNull();
    const b = withOpus(new Store(f()));
    expect(await go(b, client(output(["0", null, "9"])), client(second(""), [], 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(b, 2)).toMatchObject({ state: "scored", result: "blank" });
  });

  it("never asks when the first read is certain, and keeps the first read on any failure or refusal", async () => {
    const calm = withOpus(new Store(f())), never: AiJsonRequest[] = [];
    expect(await go(calm, client(output(["0", "12", "9"])), client(second("12"), never, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(never).toHaveLength(0);
    expect(calm.roles).toHaveLength(1);
    // A failed call: the first read stands, its dispatch is settled once.
    const failed = withOpus(new Store(f()));
    expect(await go(failed, client(output(["0", null, "9"])), client(async () => { throw new Error("provider down"); }, [], null, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(item(failed, 2)).toMatchObject({ state: "pending", result: null });
    expect(failed.settles).toEqual(["d0", "d1"]);
    // No price row for the model: refused before any call.
    const unpriced = new Store(f()), none: AiJsonRequest[] = [];
    expect(await go(unpriced, client(output(["0", null, "9"])), client(second("12"), none, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(none).toHaveLength(0);
    expect(item(unpriced, 2)).toMatchObject({ state: "pending" });
  });

  it("makes one attempt only: a client retry is refused before admission", async () => {
    const s = withOpus(new Store(f()));
    const retrying: MarkingClientFactory = (before) => ({ client: { model: MARKING_ESCALATION_MODEL, async json() { await before(); await before(); return second("12"); } }, costMicros: () => null });
    expect(await go(s, client(output(["0", null, "9"])), retrying)).toBe("finished");
    expect(s.roles.filter((r) => r.role === "escalation")).toHaveLength(1);
    expect(item(s, 2)).toMatchObject({ state: "pending" });
  });

  it("asks only items this read was asked and left unsure: a retake whose other items were decided earlier asks nothing more (#958 review)", async () => {
    // Photo a decides items 1 and 2 and leaves 3 unsure; the retake b is asked only item 3, reads it, and needs no second look.
    const s = withOpus(new Store(f(), frame("photo-esc-b", [0, 12, 9]))), asked: AiJsonRequest[] = [];
    const run2 = (photo: string, first: MarkingClientFactory) => runScanMarking(s, { parent: P, photo }, photo, first, () => new Date(s.clock).toISOString(), { escalate: client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL) });
    expect(await run2("photo-esc", client(output(["0", "12", null])))).toBe("finished");
    const firstLook = asked.length;
    expect(await run2("photo-esc-b", client({ readings: [{ item: "i3", region: "r3", state: "written", text: "9" }] }))).toBe("finished");
    expect(asked).toHaveLength(firstLook);
    expect(s.roles.filter((r) => r.role === "escalation")).toHaveLength(firstLook);
    // And when the retake leaves its one item unsure, only that item is sent.
    const t = withOpus(new Store(f(), frame("photo-esc-b", [0, 12, 9]))), sent: AiJsonRequest[] = [];
    await runScanMarking(t, { parent: P, photo: "photo-esc" }, "photo-esc", client(output(["0", "12", null])), () => new Date(t.clock).toISOString());
    await runScanMarking(t, { parent: P, photo: "photo-esc-b" }, "photo-esc-b", client({ readings: [{ item: "i3", region: "r3", state: "uncertain", text: null, issue: "unreadable" }] }), () => new Date(t.clock).toISOString(), { escalate: client({ readings: [] }, sent, 3_000, MARKING_ESCALATION_MODEL) });
    expect(sent).toHaveLength(1);
    const part = sent[0].content.find((c) => c.type === "text")!;
    if (part.type !== "text") throw new Error("text request required");
    expect((JSON.parse(part.text).items as { item: string }[]).map((i) => i.item)).toEqual(["i3"]);
  });

  it("leaves questions cut off by the photo's edge out: no call when they are the only unsure ones (#958 review)", async () => {
    const s = withOpus(new Store({ ...f(), cutOff: [2] })), asked: AiJsonRequest[] = [];
    expect(await go(s, client(output(["0", "12", "9"])), client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(asked).toHaveLength(0);
    expect(item(s, 2)).toMatchObject({ state: "pending", issue: "cut-off" });
  });

  it("skips the second look when the run's AI time is nearly used, and keeps the first read's marks (#958 review)", async () => {
    const s = withOpus(new Store(f())), asked: AiJsonRequest[] = [];
    // The first read takes 140 s of the 150 s budget: 10 s is too little for a whole second call.
    const slow: MarkingClientFactory = (before) => ({ client: { model: MARKING_MODEL, async json() { await before(); s.clock += 140_000; return output(["0", null, "9"]); } }, costMicros: () => 1_000 });
    expect(await runScanMarking(s, { parent: P, photo: "photo-esc" }, "photo-esc", slow, () => new Date(s.clock).toISOString(), { escalate: client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL), clockMs: () => s.clock })).toBe("finished");
    expect(asked).toHaveLength(0);
    expect(s.roles.filter((r) => r.role === "escalation")).toHaveLength(0);
    expect([1, 3].map((n) => item(s, n).result)).toEqual(["right", "right"]);
    expect(item(s, 2)).toMatchObject({ state: "pending" });
  });

  it("keeps the first marks when second-look crops consume the remaining time", async () => {
    const fixture = { ...f(), contentBounds: { x: 0, y: 0, width: 400, height: 300 } };
    const s = withOpus(new Store(fixture)), asked: AiJsonRequest[] = [];
    let zooms = 0;
    const store = Object.assign(s, { cropReach: async () => {
      if (++zooms === 4) s.clock += 140_000;
      return null;
    } });
    expect(await runScanMarking(store, { parent: P, photo: fixture.photo }, "photo-esc", client(output(["0", null, "9"])),
      () => new Date(s.clock).toISOString(), { escalate: client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL), clockMs: () => s.clock })).toBe("finished");
    expect(zooms).toBe(4);
    expect(asked).toHaveLength(0);
    expect(s.roles.filter(r => r.role === "escalation")).toHaveLength(0);
    expect([item(s, 1).result, item(s, 2).state, item(s, 3).result]).toEqual(["right", "pending", "right"]);
  });

  it("is refused while the month is past half the cap, so first reads always keep their room (#958 review)", async () => {
    const s = withOpus(new Store(f())), asked: AiJsonRequest[] = [];
    const period = new Date(s.clock).toISOString().slice(0, 7);
    s.spend.set("earlier", { period, reserved: MARKING_ESCALATION_CAP_MICROS - 10_000, charged: MARKING_ESCALATION_CAP_MICROS - 10_000, photo: "other" });
    expect(await go(s, client(output(["0", null, "9"])), client(second("12"), asked, 3_000, MARKING_ESCALATION_MODEL))).toBe("finished");
    expect(asked).toHaveLength(0);
    expect(s.roles.at(-1)).toEqual({ model: MARKING_ESCALATION_MODEL, role: "escalation" });
    expect([1, 3].map((n) => item(s, n).result)).toEqual(["right", "right"]);
    expect(item(s, 2)).toMatchObject({ state: "pending" });
  });

  it("is off unless SCAN_MARKING_ESCALATION is exactly on", () => {
    expect(markingEscalationClient({ SCAN_MARKING_OPENROUTER_API_KEY: "k" })).toBeUndefined();
    expect(markingEscalationClient({ SCAN_MARKING_OPENROUTER_API_KEY: "k", SCAN_MARKING_ESCALATION: "On" })).toBeUndefined();
    expect(markingEscalationClient({ SCAN_MARKING_OPENROUTER_API_KEY: "k", SCAN_MARKING_ESCALATION: "on" })).toBeTypeOf("function");
  });
});


describe("unfinished pages (scan edge sweep, 2026-11-14)", () => {
  // frame(): question 1 is 0, question 2 is 12, question 3 is 9. photo-b is a later photo of the same printing.
  const page = () => new Store(frame("photo-a"), frame("photo-b"));

  it("a page whose every answer reads blank is unfinished: no marks, no events, and a new photo of it marks it", async () => {
    const s = page();
    expect(await run(s, "photo-a", client(output(["", "", ""])))).toBe("unfinished");
    expect(s.pauses).toEqual(["unfinished"]);
    expect(s.events).toHaveLength(0);
    const before = await s.effective(P, C);
    expect(before.map((m) => [m.observation.state, m.observation.result])).toEqual([["pending", null], ["pending", null], ["pending", null]]);
    expect(markingPageView(before).completion.status).not.toBe("complete");
    // The reading is kept for the admin, in the job only.
    expect(s.jobs.get("photo-a")?.extraction?.every((o) => o.result === "blank")).toBe(true);
    // The finished page, photographed again.
    expect(await run(s, "photo-b", client(output(["0", "12", ""])))).toBe("finished");
    const after = await s.effective(P, C);
    expect(after.map((m) => m.observation.result)).toEqual(["right", "right", "blank"]);
    expect(after.every((m) => m.observation.evidence?.photoRevision === "photo-b")).toBe(true);
    await s.publish();
    expect(s.events).toHaveLength(3);
  });

  it("an answer read beside the blanks makes the page marked, and its blanks are final", async () => {
    const s = page();
    expect(await run(s, "photo-a", client(output(["0", "", ""])))).toBe("finished");
    expect((await s.effective(P, C)).map((m) => m.observation.result)).toEqual(["right", "blank", "blank"]);
    // A later photo never reads a final mark again, a blank included: a later answer is a second try.
    const requests: AiJsonRequest[] = [];
    expect(await run(s, "photo-b", client(output(["0", "12", "9"]), requests))).toBe("finished");
    expect(requests).toHaveLength(0);
    expect((await s.effective(P, C)).map((m) => [m.observation.result, m.observation.evidence?.photoRevision])).toEqual([["right", "photo-a"], ["blank", "photo-a"], ["blank", "photo-a"]]);
  });

  it("the page rule", () => {
    const e = expectedItems(frame());
    const marks = e.map((x) => ({ expected: x, observation: firstObservation(x, "photo-a"), originalEvent: null, eventId: null, at: "", model: null, prompt: null }));
    const all = e.map((x) => ({ ...firstObservation(x, "photo-a"), state: "scored" as const, result: "blank" as const }));
    expect(unfinishedPage(marks, all)).toBe(true);
    expect(unfinishedPage(marks, all.map((o, n) => n === 2 ? { ...o, state: "pending" as const, result: null } : o))).toBe(false);
    expect(unfinishedPage(marks.map((m) => ({ ...m, observation: { ...m.observation, state: "scored" as const, result: "right" as const } })), all)).toBe(false);
  });
});


beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); });
afterEach(() => { setProductObserver(null); vi.restoreAllMocks(); });
it("reports committed marking completion separately from team checks and emits no completion from reads or finished retries", async () => {
  const events: ProductEvent[] = []; setProductObserver((event) => { events.push(event); });
  for (const unsure of [false, true]) {
    const photo = unsure ? "team-photo" : "complete-photo", s = new Store(frame(photo));
    // Keep this test's fake claim consistent with the SQL's finished-job guard.
    const claim = s.claim.bind(s);
    s.claim = async (ref, token, f) => s.jobs.get(ref.photo)?.done ? "unavailable" : claim(ref, token, f);
    expect(await run(s, photo, client(output(unsure ? ["0", null, "9"] : ["0", "12", "9"])))).toBe("finished");
    expect(events.at(-1)?.code).toBe(unsure ? "scan.marking_team_pending" : "scan.marking_complete");
    const count = events.length;
    await s.effective(P, C);
    expect(await run(s, photo, client(output(["0", "12", "9"])))).toBe("unavailable");
    expect(events).toHaveLength(count);
  }
  expect(JSON.stringify(events)).not.toMatch(/SECRET|EXAMPLE|readAnswerText|private-item/);
});
it("reports an unexpected provider failure that becomes pending without a false completion", async () => {
  const events: ProductEvent[] = []; setProductObserver((event) => { events.push(event); });
  const s = new Store(frame());
  expect(await run(s, "photo-a", client(async () => { throw Error("PRIVATE CHILD WORDS"); }))).toBe("pending");
  expect(events.map((e) => e.code)).toEqual(["scan.marking_failed"]);
  expect(JSON.stringify(events)).not.toContain("PRIVATE");
});

it("reads the two time fields in the answer request and leaves answer effects independent", async () => {
  const box = { x: 30, y: 300, width: 40, height: 25 };
  const first = { ...box, x: 10 }, last = { ...box, x: 80 };
  const contract = { pageOfDay: 1, layout: { version: V2_SCAN_LAYOUT_VERSION, side: "front" },
    captures: [{ id: "private-capture-id", kind: "time-log", box, fields: [
      { name: "start", box: first, reach: first }, { name: "finish", box: last, reach: last },
    ] }],
  } as PagePrintContract;
  const unclear = { state: "unclear" as const, start: null, finish: null, startMinutes: null, endMinutes: null, minutes: null };
  const time = (region: string, text: string | null) => ({ ...reading(region, text, text === null ? "blurry" : null), item: "c1" });
  const cases: { fields: (string | null)[]; result: TimeLogReading | undefined; absent?: boolean; cutOff?: (typeof box)[]; fail?: boolean }[] = [
    { fields: ["9:05 AM", "9:23 AM"], result: { state: "read", start: "9:05 AM", finish: "9:23 AM", startMinutes: 545, endMinutes: 563, minutes: 18 } },
    { fields: ["11:50", "12:10"], result: { state: "read", start: "11:50", finish: "12:10", startMinutes: 710, endMinutes: 730, minutes: 20 } },
    { fields: ["", ""], result: { state: "blank", start: null, finish: null, startMinutes: null, endMinutes: null, minutes: null } },
    { fields: [null, "9:23"], result: { ...unclear, finish: "9:23" } },
    { fields: ["09:23", "09:05"], result: { ...unclear, start: "09:23", finish: "09:05" } },
    { fields: ["9:00 AM", "1:30 PM"], result: { ...unclear, start: "9:00 AM", finish: "1:30 PM" } },
    { fields: ["9:5", "9:23"], result: { ...unclear, start: "9:5", finish: "9:23" } },
    { fields: ["9:\0", "9:23"], result: { ...unclear, finish: "9:23" } },
    { fields: ["9:\ud800", "9:23"], result: { ...unclear, finish: "9:23" } },
    { fields: ["09:05"], result: { ...unclear, start: "09:05" } },
    { fields: ["09:05", "09:23"], result: undefined, absent: true },
    ...[[first], [last], [first, last]].map(cutOff => ({ fields: [], cutOff, result: unclear })),
    { fields: ["09:05", "09:23"], result: { state: "read", start: "09:05", finish: "09:23", startMinutes: 545, endMinutes: 563, minutes: 18 }, fail: true },
    { fields: ["9:00 AM", "1:30 PM"], result: { ...unclear, start: "9:00 AM", finish: "1:30 PM" }, fail: true },
  ];
  for (const row of cases) {
    const f = Object.assign(frame("photo-time", [12]), {
      timeLogFields: timeLogFields(row.absent ? { ...contract, captures: [] } : contract, candidate => !row.cutOff?.includes(candidate)),
    });
    const store = new Store(f), requests: AiJsonRequest[] = [];
    const prior = store.extract.bind(store);
    const extract = vi.spyOn<MarkingStore, "extract">(store, "extract");
    const writeCapture = vi.fn(() => { if (row.fail) throw Error("time log write failed"); });
    extract.mockImplementation(async (ref, token, observations, model, escalation, timeLog) => {
      try { if (timeLog) writeCapture(); } catch { /* database savepoint */ }
      return prior(ref, token, observations, model, escalation);
    });
    const readings = [reading("r1", "12"), ...row.fields.map((text, n) => time(`c1-${n + 1}`, text))];
    expect(await run(store, f.photo, client({ readings }, requests))).toBe("finished");
    expect(requests).toHaveLength(1);
    expect(requests[0].content.filter(part => part.type === "image")).toHaveLength(1);
    const metadata = requests[0].content[0];
    expect(metadata.type).toBe("text");
    if (metadata.type !== "text") throw Error("request metadata");
    const { items } = JSON.parse(metadata.text);
    expect(items.filter((item: { item: string }) => item.item === "c1")).toEqual(row.absent || row.cutOff ? [] : [
      { item: "c1", region: "c1-1", box: first, reach: first, kind: "time" },
      { item: "c1", region: "c1-2", box: last, reach: last, kind: "time" },
    ]);
    for (const secret of [P, C, W, "private-capture-id", "private-item-0", "SECRET EXAMPLE"]) expect(metadata.text).not.toContain(secret);
    expect(extract.mock.calls[0][2]).toHaveLength(1);
    expect((extract.mock.calls[0] as unknown[])[5]).toEqual(row.result);
    expect(writeCapture).toHaveBeenCalledTimes(row.absent ? 0 : 1);
    expect([...store.items.values()][0].observation.result).toBe("right");
    expect(store.events).toHaveLength(1);
  }
});

it("reads blank, obscured and filled Time boxes alongside answers", async () => {
  const start = { x: 20, y: 10, width: 40, height: 20 };
  const finish = { ...start, x: 80 };
  const reach = (box: typeof start) => ({ ...box, x: box.x - 6, width: box.width + 12 });
  const frameWithTime: MarkingFrame = { ...frame("photo-a"),
    timeLogFields: [
      { name: "start", box: start, reach: reach(start) },
      { name: "finish", box: finish, reach: reach(finish) },
    ],
  };
  const printedColon = Buffer.from(
    '<svg width="130" height="50"><rect width="130" height="50" fill="white"/>'
    + '<path d="M40 17h2m-2 6h2m58-6h2m-2 6h2" stroke="black" stroke-width="2"/></svg>');
  const image = await sharp(printedColon).jpeg().toBuffer();
  for (const expectedState of ["blank", "unclear", "read"] as const) {
    const store = Object.assign(new Store({ ...frameWithTime, cropTimeBox: zoomScanAnswerReach }),
      { image: async () => image });
    const extracts = vi.spyOn<MarkingStore, "extract">(store, "extract");
    const requests: AiJsonRequest[] = [];
    const timeNames = ["Close-up of time box c1-1", "Close-up of time box c1-2"];
    const marked = await run(store, "photo-a", client(async () => {
      const captions = requests[0].content.filter(part => part.type === "text").map(part => part.text);
      const uncertain = expectedState === "unclear" || !timeNames.every(name => captions.includes(name));
      const preservesColon = requests[0].system.includes("Keep the preprinted colon as the separator");
      return { readings: [...output(["0", "12", "9"]).readings,
        ...["c1-1", "c1-2"].map((region, i) => ({
          item: "c1", region, verdict: null, reason: null,
          text: expectedState === "read" ? (preservesColon ? ["9:05", "9:23"] : ["905", "923"])[i] : null,
          state: uncertain ? "uncertain" : expectedState === "read" ? "written" : "blank",
          issue: uncertain ? "unreadable" : null,
        }))] };
    }, requests));
    expect(marked).toBe("finished");
    expect(extracts.mock.calls[0][5]).toMatchObject({ state: expectedState, minutes: expectedState === "read" ? 18 : null });
    expect(requests[0].system).toContain("preprinted colon");
    expect(requests[0].system).toContain("faint or ambiguous handwriting");
    expect(requests[0].content.slice(-4).map(part => part.type === "text" ? part.text : part.type))
      .toEqual([timeNames[0], "image", timeNames[1], "image"]);
    expect([...store.items.values()].map(item => item.observation.result)).toEqual(["right", "right", "right"]);
    expect(requests).toHaveLength(1);
  }
});

it("reads the time boxes on a first page whose answers need no reading and never changes its marks", async () => {
  const first = { x: 10, y: 300, width: 40, height: 25 }, last = { ...first, x: 80 };
  const contract = { pageOfDay: 1, layout: { version: V2_SCAN_LAYOUT_VERSION, side: "front" },
    captures: [{ id: "capture", kind: "time-log", box: first, fields: [{ name: "start", box: first, reach: first }, { name: "finish", box: last, reach: last }] }],
  } as PagePrintContract;
  const times = { readings: [["c1-1", "11:50"], ["c1-2", "12:10"]].map(([region, text]) => ({ ...reading(region, text), item: "c1" })) };
  const read: TimeLogReading = { state: "read", start: "11:50", finish: "12:10", startMinutes: 710, endMinutes: 730, minutes: 20 };
  const unclear: TimeLogReading = { state: "unclear", start: null, finish: null, startMinutes: null, endMinutes: null, minutes: null };
  const all = new Map([[1, "covered"], [2, "covered"], [3, "covered"]] as const);
  // Each case runs a second photo of the page (or a covered one) with and without its time boxes: the marks must match.
  const cases: { name: string; held?: typeof all; scoredFirst: boolean; ai: (requests: AiJsonRequest[]) => MarkingClientFactory;
    timeLog: TimeLogReading; sent: boolean; refuseSettle?: boolean; short?: boolean; fullBudget?: boolean;
    crop?: "missing" | "start" | "finish" | "invalid" | "throws" | "cut-off" }[] = [
    { name: "answers already scored", scoredFirst: true, ai: requests => client(times, requests), timeLog: read, sent: true },
    { name: "every answer covered", held: all, scoredFirst: false, ai: requests => client(times, requests), timeLog: read, sent: true },
    { name: "marking client off", scoredFirst: true, ai: () => () => null, timeLog: unclear, sent: false },
    { name: "admission refuses", scoredFirst: true, ai: requests => client(times, requests, null, "unpriced"), timeLog: unclear, sent: false },
    { name: "the shared monthly budget is full", scoredFirst: true, ai: requests => client(times, requests), timeLog: unclear, sent: false, fullBudget: true },
    { name: "time is short", scoredFirst: true, ai: requests => client(times, requests), timeLog: unclear, sent: false, short: true },
    ...(["missing", "start", "finish", "invalid", "throws", "cut-off"] as const).map(crop => ({
      name: `crop unavailable: ${crop}`, scoredFirst: true, ai: (requests: AiJsonRequest[]) => client(times, requests), timeLog: unclear, sent: false, crop,
    })),
    { name: "provider failure", scoredFirst: true, ai: requests => client(async () => { throw Error("PRIVATE"); }, requests), timeLog: unclear, sent: true },
    { name: "settlement failure", scoredFirst: true, ai: requests => client(times, requests, 321), timeLog: read, sent: true, refuseSettle: true },
  ];
  for (const row of cases) {
    const outcome = async (withTimes: boolean) => {
      const cropTimeBox: MarkingFrame["cropTimeBox"] = row.crop === "missing" ? undefined : async (_image, box) => {
        if (row.crop === "throws") throw Error("unreadable crop");
        if ((row.crop === "start" && box === first) || (row.crop === "finish" && box === last)) return null;
        return new Uint8Array(row.crop === "invalid" ? [] : [1]);
      };
      const later: MarkingFrame = { ...frame("photo-later"), ...(row.held ? { held: row.held } : {}),
        ...(withTimes ? { timeLogFields: timeLogFields(contract, () => row.crop !== "cut-off"), cropTimeBox } : {}) };
      const store = new Store(frame("photo-first"), later), requests: AiJsonRequest[] = [];
      if (row.scoredFirst) expect(await run(store, "photo-first", client(output(["0", "12", "9"])))).toBe("finished");
      store.clock += 181_000;
      const extract = vi.spyOn<MarkingStore, "extract">(store, "extract");
      const before = store.settles.length, priorAdmissions = store.roles.length;
      if (withTimes && row.refuseSettle) store.settleFails.add(`d${store.spend.size}`);
      if (withTimes && row.fullBudget) store.spend.set("shared", { period: new Date(store.clock).toISOString().slice(0, 7), reserved: MARKING_CAP_MICROS, charged: null });
      const ai = withTimes ? row.ai(requests) : () => { throw Error("no call without time boxes"); };
      const status = await runScanMarking(store, { parent: P, photo: later.photo }, later.photo, ai,
        () => new Date(store.clock).toISOString(), { aiTimeLeftMs: row.short ? () => 1 : undefined });
      return { status, items: [...store.items.values()].map(m => m.observation), events: store.events.length, pauses: store.pauses,
        timeLog: extract.mock.calls[0]?.[5], requests, settles: store.settles.length - before, admissions: store.roles.length - priorAdmissions };
    };
    const without = await outcome(false), withTimes = await outcome(true);
    expect(withTimes, row.name).toMatchObject({ status: without.status, items: without.items, events: without.events, pauses: without.pauses, timeLog: row.timeLog });
    expect(withTimes.settles, row.name).toBe(row.refuseSettle ? 2 : Number(row.sent));
    expect(withTimes.requests, row.name).toHaveLength(Number(row.sent));
    if (row.crop) expect(withTimes.admissions, row.name).toBe(0);
    if (row.fullBudget) expect(withTimes.admissions, row.name).toBe(1);
    if (row.sent) {
      const metadata = withTimes.requests[0].content[0];
      if (metadata.type !== "text") throw Error("request metadata");
      expect(JSON.parse(metadata.text).items.map((i: { region: string }) => i.region), row.name).toEqual(["c1-1", "c1-2"]);
    }
  }
});

it("uses the v2 registry for each supported kind and keeps undecidable readings pending", () => {
  const examples = [
    { kind: "whole-number", value: "1200", right: "1,200", wrong: "1201", unclear: "1,20" },
    { kind: "digit", value: "7", right: "7", wrong: "8", unclear: "10" },
    { kind: "quantity", value: "12", unit: "litres", right: "12 litres", wrong: "13", unclear: "12 grams" },
    { kind: "radical", value: "2sqrt(3)", right: "√12", wrong: "√18", unclear: "√" },
    { kind: "simplest-radical", value: "sqrt(3)/2", right: "√3/2", wrong: "5√3/3", unclear: "5√/6" },
    { kind: "simplest-radical", value: "2sqrt(3)", right: "2√3", wrong: "√12", unclear: "2√" },
    { kind: "signed-number", value: "-4", right: "−4", wrong: "4", unclear: "−?" },
    { kind: "simplified-expression", value: "-2x+3", right: "3−2x", wrong: "3+2x", unclear: "3−?" },
    { kind: "solution-pair", value: "(-2, 5)", right: "y=5, x=−2", wrong: "(5,-2)", unclear: "(?,5)" },
    { kind: "complex-number", value: "2-3i", right: "-3i+2", wrong: "3i+2", unclear: "2-i?" },
    { kind: "linear-inequality", value: "-2<x<=5", right: "5≥x>−2", wrong: "-2≤x≤5", unclear: "-2<x≤" },
    { kind: "linear-inequality", value: "empty set", right: "∅", wrong: "x≥3", unclear: "x>" },
    { kind: "linear-inequality", value: "x<=-3", right: "-3≥x", wrong: "-3>x", unclear: "x-3" },
    { kind: "quadratic-solutions", value: "-5/4, 3/4", right: "3/4 or -5/4", wrong: "-5/4, -3/4", unclear: "-5/4, ?"},
    { kind: "quadratic-solutions", value: "-2, 6", right: "2±4", wrong: "2, 6", unclear: "2±" },
    { kind: "quadratic-solutions", value: "-3, 3", right: "±3", wrong: "3", unclear: "±" },
    { kind: "quadratic-solutions", value: "(5±√33)/2", right: "x=(5±√33)/2", wrong: "(5±√37)/2", unclear: "(5±√)/2" },
  ] as const;
  for (const sample of examples) {
    const f = frame("registry-photo", [999]);
    const question = f.questions[0];
    question.v2 = { itemId: "v2:sheet/1/front/1", snapshotId: "snapshot", sheetId: "sheet", attempt: 1,
      parts: [{ name: "answer", kind: sample.kind, value: sample.value, ...("unit" in sample ? { unit: sample.unit } : {}) }] };
    question.regions = [{ ...question.regions![0], id: "answer" }];
    for (const [text, value] of [[sample.right, "right"], [sample.wrong, "wrong"], [sample.unclear, null], ["", "blank"]] as const) {
      const [marked] = readMarkingOutput(f, { readings: [reading("r1", text)] });
      expect(marked).toMatchObject({ result: value, identity: { itemId: question.v2.itemId } });
    }
    const [uncertain] = readMarkingOutput(f, { readings: [reading("r1", sample.right, "blurry")] });
    expect(uncertain).toMatchObject({ result: null, certainty: "uncertain" });
  }
});

it("marks a grouped answer against the key and keeps the raw text the child wrote", () => {
  const answer = 2520;
  const frame = { parentId: "p", childId: "c", photo: "photo", workbookId: "w", printedRevision: "r", pageId: "page", pageNumber: 1, ready: true,
    questions: [{ number: 1, package: { id: "item", ref: { source: "workbook", workbookId: "w", page: 1, question: 1 }, text: "",
      item: { format: "write-number", scorable: true, parentChecked: false, checks: [], error: null, regions: [{ id: "a", kind: "box", label: null, answer: { type: "number", value: answer } }] },
      answer: null, operation: null, steps: [], wrongAnswers: [], skill: { standard: "2.4", skills: [] } },
      regions: [{ id: "a", kind: "box", box: { x: 10, y: 10, width: 20, height: 20 } }], teaching: null }] } as unknown as MarkingFrame;
  const read = (text: string) => readMarkingOutput(frame, { readings: [{ item: "i1", region: "r1", state: "written", text, issue: null, verdict: null, reason: null }] })[0];
  expect(read("2,520")).toMatchObject({ result: "right", readAnswerText: "2,520" });
  expect(read("2 520")).toMatchObject({ result: "right", readAnswerText: "2 520" });
  expect(read("2,530")).toMatchObject({ result: "wrong", readAnswerText: "2,530" });
  expect(read("25 20")).toMatchObject({ result: null, state: "pending", readAnswerText: "25 20" });
});

describe("v2 answer layouts", () => {
  function v2Frame(parts: AnswerPart[]): MarkingFrame {
    const f = frame("layout-photo", [999]), question = f.questions[0];
    question.v2 = { itemId: "v2:sheet/1/front/1", snapshotId: "snapshot", sheetId: "sheet", attempt: 1, parts };
    question.regions = parts.map((p, n) => ({ id: p.name, kind: p.kind === "solution-kind" ? "choice" : "box", box: { x: 10 + n * 40, y: 30, width: 30, height: 30 } }));
    return f;
  }
  const texts = (values: (string | null)[]) => ({ readings: values.map((text, n) => reading(n === 0 ? "r1" : `r1-${n + 1}`, text, text === null ? "blurry" : null)) });
  const mark = (parts: AnswerPart[], values: (string | null)[]) => readMarkingOutput(v2Frame(parts), texts(values))[0];
  it("checks a separate replacement against the key and holds competing readings", () => {
    const f = v2Frame([{ name: "answer", kind: "whole-number", value: "53" }]);
    const read = (text: string, issue: string) => {
      const response = texts([text]);
      Object.assign(response.readings[0], { issue });
      return response;
    };
    const clear = read("53", "clear-replacement");
    expect(validMarkingOutput(f, clear)).toBe(true);
    expect(readMarkingOutput(f, clear)[0]).toMatchObject({ state: "scored", result: "right", readAnswerText: "53" });
    expect(readMarkingOutput(f, read("51", "clear-replacement"))[0]).toMatchObject({ state: "scored", result: "wrong" });
    for (const issue of ["multiple-marks", "overwritten"]) {
      const prior = readMarkingOutput(f, read("51", issue));
      expect(prior[0]).toMatchObject({ state: "pending", result: null });
      expect(readMarkingOutput(f, clear, { confirmAgainst: prior })[0]).toMatchObject({ state: "pending", result: null });
    }
  });

  const withRemainder = divisionAnswer(291, 23, 2).parts;
  const noRemainder = divisionAnswer(276, 23, 2).parts;

  it.each([
    { sonnet: ["11", "2"], opus: ["11", "2"], result: "wrong" },
    { sonnet: ["11", "2"], opus: ["12", "2"], result: null },
    { sonnet: ["11", ""], opus: ["11", "2"], result: null },
    { sonnet: ["11", "2"], opus: ["11"], result: null },
  ] as const)("checks all visible boxes before scoring an overwritten v2 answer: $sonnet / $opus", async ({ sonnet, opus, result }) => {
    const f = v2Frame(withRemainder), store = new Store(f);
    store.prices.set(MARKING_ESCALATION_MODEL, 20_000);
    const extraction = texts([...sonnet]);
    Object.assign(extraction.readings[0], { issue: "overwritten" });
    const second = texts([...opus]);
    Object.assign(second.readings[0], { issue: "overwritten" });
    expect(await runScanMarking(store, { parent: P, photo: f.photo }, "overwrite-v2", client(extraction),
      () => new Date(store.clock).toISOString(), { escalate: client(second, [], 3_000, MARKING_ESCALATION_MODEL) })).toBe("finished");
    const mark = [...store.items.values()][0];
    expect(mark.observation.result).toBe(result);
    expect(waitsForTeam(mark)).toBe(result === null);
  });

  it("marks an exact equation solution from its x box and leaves an unfinished equation pending", () => {
    const parts: AnswerPart[] = [{ name: "x", kind: "fraction", value: "-1 1/2" }];
    expect(mark(parts, ["x = −1.50"])).toMatchObject({ result: "right", readAnswerText: "x = −1.50" });
    expect(mark(parts, ["−1.50001"])).toMatchObject({ result: "wrong", readAnswerText: "−1.50001" });
    expect(mark(parts, ["2x = −3"])).toMatchObject({ result: null, state: "pending", issue: "answer-form" });
  });

  describe("with a line drawing", () => {
    const graph = lineGraphOf("line.intercept", { slope: 1, ordinate: 1 })!; // y = x - 1, so b = -1
    const grid = { x: 20, y: 100, width: 250, height: 250 };
    const RIGHT = "1 -2,-3 1,0 4,3", WRONG = "1 -2,-2 1,1 4,4", NEAR = "1 -2,-2.58 1,0.42 4,3.42";
    const strokes: Record<string, [{ x: number; y: number }, { x: number; y: number }]> = {
      [RIGHT]: [{ x: -2, y: -3 }, { x: 4, y: 3 }], [WRONG]: [{ x: -2, y: -2 }, { x: 4, y: 4 }], [NEAR]: [{ x: -2, y: -2.58 }, { x: 4, y: 3.42 }] };
    function drawingFrame(visible = true): MarkingFrame {
      const f = v2Frame([{ name: "answer", kind: "signed-number", value: "-1" }]);
      f.questions[0].v2!.drawing = { box: grid, graph, visible };
      return f;
    }
    function photo(drawn: string | null) {
      const r = blankPage(300, 380);
      drawLineGrid(r, grid, graph);
      if (drawn) drawGridStroke(r, grid, graph, ...strokes[drawn]);
      return r;
    }
    const markDrawn = (box: string | null, said: string | null, drawn: string | null, f = drawingFrame()) =>
      readMarkingOutput(f, texts([box, said]), { raster: photo(drawn) })[0];

    it.each([
      ["a right box and a right line", "-1", RIGHT, RIGHT, "right", "-1"],
      ["a right box and a wrong line", "-1", WRONG, WRONG, "wrong", "-1"],
      ["a right box and an empty grid", "-1", "", null, null, "-1"],
      ["a right box and a line claimed on an empty grid", "-1", RIGHT, null, null, "-1"],
      ["a right box and a line between the tolerances", "-1", NEAR, NEAR, null, "-1"],
      ["a right box and an unreadable grid", "-1", null, RIGHT, null, "-1"],
      ["a wrong box and a right line", "5", RIGHT, RIGHT, "wrong", "5"],
      ["a wrong box and a wrong line", "5", WRONG, WRONG, "wrong", "5"],
      ["an empty box and a right line", "", RIGHT, RIGHT, null, "Line drawing"],
      ["an empty box and an empty grid", "", "", null, "blank", ""],
    ] as const)("%s", (_, box, said, drawn, result, readAnswerText) => {
      const marked = markDrawn(box, said, drawn);
      expect(marked).toMatchObject({ result, state: result === null ? "pending" : "scored", readAnswerText });
      expect(marked.regions.map(r => r.regionId)).toEqual(["answer", "drawing"]);
      expect(marked.regions[0].result).toBe(box === "-1" ? "right" : box === "5" ? "wrong" : "blank");
    });

    it("marks every box and drawing pair with one rule: unsure wins over wrong, and wrong over right", () => {
      const parts: AnswerPart[] = [{ name: "answer", kind: "signed-number", value: "-1" }];
      const reading = (regionId: string, result: "right" | "wrong" | "blank" | null) =>
        ({ regionId, text: result === "blank" ? "" : "x", value: null, certainty: result ? "certain" as const : "uncertain" as const, result, issue: result ? null : "unreadable" as const });
      // Rows: the box. Columns: the drawing, in the order right, wrong, blank, unsure.
      const grid = {
        right: ["right", "wrong", null, null],
        wrong: ["wrong", "wrong", "wrong", null],
        blank: [null, "wrong", "blank", null],
        unsure: [null, null, null, null],
      } as const;
      const results = ["right", "wrong", "blank", null] as const;
      for (const [box, row] of Object.entries(grid)) {
        const boxResult = box === "unsure" ? null : box as "right" | "wrong" | "blank";
        expect(results.map(drawn => v2MarkedParts(parts, [reading("answer", boxResult), reading("drawing", drawn)]).result)).toEqual(row);
      }
    });

    it("never reads a cut-off grid or a grid with no image, and keeps its box reading", () => {
      const cut = drawingFrame(false);
      expect(markDrawn("-1", RIGHT, RIGHT, cut)).toMatchObject({ result: null, state: "pending", issue: "cut-off" });
      expect(markDrawn("-1", RIGHT, RIGHT, cut).regions).toMatchObject([{ result: "right" }, { result: null, issue: "cut-off" }]);
      expect(readMarkingOutput(drawingFrame(), texts(["-1", RIGHT]))[0]).toMatchObject({ result: null, issue: "read-failed" });
    });

    it("asks the reader for a visible grid without its key, and never for a cut-off grid", () => {
      const sent = (f: MarkingFrame) => {
        const request = markingRequest(f, new Uint8Array([1])), meta = request.content[0];
        return { system: request.system, items: (meta.type === "text" ? JSON.parse(meta.text).items : []) as Record<string, unknown>[] };
      };
      const visible = sent(drawingFrame()), cut = sent(drawingFrame(false));
      expect(visible.items.map(i => i.kind)).toEqual(["text", "drawing"]);
      expect(visible.items[1]).toEqual({ item: "i1", region: "r1-2", box: grid, reach: grid, kind: "drawing", grid: { left: graph.left, bottom: graph.bottom, cells: graph.cells, lineCount: 1 } });
      expect(visible.system).toContain("For a drawing region");
      // Drawing pages change what the reader is sent, so v2 readings record a new prompt version.
      expect(MARKING_V2_PROMPT_VERSION).toBe("whole-page-v2-readings-v4");
      expect(cut.items.map(i => i.kind)).toEqual(["text"]);
      expect(sent(v2Frame([{ name: "answer", kind: "signed-number", value: "-1" }])).system).not.toContain("For a drawing region");
    });

    it("lets a second look decide an unsure drawing, but never asks it about a cut-off grid", () => {
      const f = drawingFrame(), first = readMarkingOutput(f, texts(["-1", NEAR]), { raster: photo(RIGHT) });
      expect(first[0]).toMatchObject({ result: null, state: "pending" });
      const asked = unsureItems(first, f);
      expect(asked).toEqual([f.questions[0].v2!.itemId]);
      const second = readMarkingOutput(f, texts(["-1", RIGHT]), { raster: photo(RIGHT) });
      expect(mergeSecondLook(first, second, asked).observations[0]).toMatchObject({ result: "right", state: "scored" });
      const cut = drawingFrame(false);
      expect(unsureItems(readMarkingOutput(cut, texts(["-1", null]), { raster: photo(RIGHT) }), cut)).toEqual([]);
    });

    it("never pays for a second look at a grid that code could not check in its pixels", () => {
      const f = drawingFrame(), unprinted = blankPage(300, 380);
      drawGridStroke(unprinted, grid, graph, ...strokes[RIGHT]);
      for (const [box, raster, issue] of [["-1", unprinted, "alignment"], [null, unprinted, "alignment"], ["-1", undefined, "read-failed"], [null, undefined, "read-failed"]] as const) {
        const first = readMarkingOutput(f, texts([box, RIGHT]), { raster });
        expect(first[0]).toMatchObject({ result: null, state: "pending" });
        expect(first[0].regions[1]).toMatchObject({ regionId: "drawing", issue });
        expect(unsureItems(first, f)).toEqual([]);
      }
    });
  });

  it("marks the product of two two-digit factors and an exact quotient in a single answer area", () => {
    const product = productAnswer(48, 75).parts;
    expect(mark(product, ["3,600"])).toMatchObject({ result: "right", readAnswerText: "3,600" });
    expect(mark(product, ["3360"]).result).toBe("wrong");
    expect(mark(divisionAnswer(276, 23, 1).parts, ["12"]).result).toBe("right");
  });

  it("marks the written discriminant and the selected solution kind together", () => {
    for (const [constant, discriminant, choice] of [
      [-1, "4", "two different real solutions"],
      [0, "0", "one repeated solution"],
      [1, "-4", "two complex solutions"],
    ] as const) {
      const parts = discriminantAnswer(1, 0, constant)!.parts;
      expect(mark(parts, [discriminant, choice])).toMatchObject({ result: "right" });
      expect(mark(parts, ["9", choice])).toMatchObject({ result: "wrong" });
      expect(mark(parts, [discriminant, choice === "one repeated solution" ? "two complex solutions" : "one repeated solution"])).toMatchObject({ result: "wrong" });
      expect(mark(parts, [discriminant, null])).toMatchObject({ result: null, state: "pending" });
    }
  });

  it("marks a quotient and a remainder in two areas", () => {
    const rows: [AnswerPart[], (string | null)[], string | null, string][] = [
      [withRemainder, ["12", "15"], "right", "certain"],
      [withRemainder, ["12", "R15"], "right", "certain"],
      [withRemainder, ["12", "r 15"], "right", "certain"],
      [withRemainder, ["12", "R5"], "wrong", "certain"],
      [withRemainder, ["13", "15"], "wrong", "certain"],
      [withRemainder, ["12 R15", ""], null, "uncertain"],
      [withRemainder, ["12", ""], null, "certain"],
      [withRemainder, ["", ""], "blank", "certain"],
      [noRemainder, ["12", ""], "right", "certain"],
      [noRemainder, ["11", ""], "wrong", "certain"],
      [noRemainder, ["", ""], "blank", "certain"],
      [noRemainder, [null, ""], null, "uncertain"],
      [noRemainder, ["12", "R0"], "right", "certain"],
      [noRemainder, ["", "0"], null, "certain"],
    ];
    for (const [parts, values, result, certainty] of rows) {
      const marked = mark(parts, values);
      expect([parts[1].value, values, marked.result, marked.state, marked.certainty]).toEqual([parts[1].value, values, result, result === null ? "pending" : "scored", certainty]);
    }
    // The blank remainder 0 stays blank in its own reading; only the mark of the item follows the quotient.
    expect(mark(noRemainder, ["12", ""]).regions).toMatchObject([{ regionId: "quotient", result: "right" }, { regionId: "remainder", result: "blank", text: "" }]);
  });

  it("marks a chain of blanks with one wrong as wrong, and reads a leading zero as the number", () => {
    const chain: AnswerPart[] = ["12", "15", "18", "21"].map((value, n) => ({ name: `blank-${n + 1}`, kind: "whole-number", value }));
    expect(mark(chain, ["12", "15", "18", "21"])).toMatchObject({ result: "right", state: "scored" });
    expect(mark(chain, ["12", "16", "18", "21"])).toMatchObject({ result: "wrong", state: "scored", regions: [{ result: "right" }, { result: "wrong", value: "16" }, { result: "right" }, { result: "right" }] });
    expect(mark(chain, ["12", "16", null, "21"])).toMatchObject({ result: null, state: "pending" });
    expect(mark([{ name: "answer", kind: "whole-number", value: "73" }], ["073"])).toMatchObject({ result: "right", readAnswerText: "073", regions: [{ value: "73" }] });
  });

  it("reads an area reported blank with no text and no issue as blank, as v1 does", () => {
    const f = v2Frame(noRemainder);
    const blank = (region: string) => ({ item: "i1", region, state: "blank", text: null, issue: null, verdict: null, reason: null });
    expect(readMarkingOutput(f, { readings: [blank("r1"), blank("r1-2")] })[0]).toMatchObject({ result: "blank", state: "scored", readAnswerText: "" });
    expect(readMarkingOutput(f, { readings: [{ ...blank("r1"), issue: "blurry" }, blank("r1-2")] })[0]).toMatchObject({ result: null, state: "pending" });
    expect(readMarkingOutput(f, { readings: [{ ...blank("r1"), text: "9" }, blank("r1-2")] })[0]).toMatchObject({ result: null, state: "pending" });
  });
});

// SCAN_MARKING_PRIVATE_FIXTURES overrides the default directory outside the checkout.
// The folder contains expectations, bound frame sources, straightened images and recorded-readings.json.
// This hook replays recorded readings offline with a synthetic marking client.
const privateFixtures = resolve(process.env.SCAN_MARKING_PRIVATE_FIXTURES || "../unica-lane2-evidence/scan-overwrite-fixtures");
vi.mock("server-only", () => ({}));

it.skipIf(!existsSync(privateFixtures))("replays private scan marking fixtures", async () => {
  const dir = privateFixtures;
  const { createClient } = await import("@supabase/supabase-js");
  const { scanMarkingStore } = await import("@/lib/scan-marking-store");
  const readJson = async (file: string) => JSON.parse(await readFile(resolve(dir, file), "utf8"));
  type Truth = { question: number; key: string; written: string; read: string[] | null;
    result: "right" | "wrong" | "blank"; reviewAllowed?: boolean };
  type Recorded = {
    source: string;
    first: unknown;
    second?: unknown;
    baseline?: { first: unknown; pendingQuestion: number; expectedIssue: string };
  };
  const expectations = await readJson("expectations.json") as Record<string, Truth[]>;
  const recorded = await readJson("recorded-readings.json") as Record<string, Recorded>;
  const pages = Object.entries(expectations);
  const total = pages.reduce((n, [, questions]) => n + questions.length, 0);
  if (!pages.length || !total) throw Error("Private fixture expectations are empty");

  const now = Date.now(), zone = "America/Vancouver";
  const time = formatInZone(now, zone, { hour: "numeric", minute: "2-digit", hour12: true })
    .replace(/[ap]\.m\./i, period => period.replaceAll(".", "").toUpperCase());
  const offset = formatInZone(now, zone, { timeZoneName: "shortOffset" }).match(/GMT(.+)$/)?.[1]?.replace("-", "−");
  const started = `${localDay(now, zone)}, ${time} local${offset ? ` (UTC${offset})` : ""}`;
  const rows: string[] = [], baselineRows: string[] = [];
  let passed = 0;
  const cell = (value: string | null | undefined) => (value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
  for (const [page, truth] of pages) {
    const replay = recorded[page];
    if (!replay) throw Error(`No extraction fixture for page ${page}`);
    const first = client(replay.first);
    const escalate = client(async () => {
      if (replay.second == null) throw Error("No recorded second look");
      return replay.second;
    }, [], null, MARKING_ESCALATION_MODEL);
    const source = await readJson(`page-${page}-frame-source.json`);
    const straight = await readFile(resolve(dir, `page-${page}-straight.jpg`));
    const db = createClient<Database>("https://marking-fixture.example.test", "local-fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const { pathname } = new URL(String(input));
        if (pathname.endsWith("/rpc/scan_marking_command") && JSON.parse(String(init?.body)).p_action === "frame") {
          return Response.json(source.frame);
        }
        if (pathname.endsWith("/workbook_item_answers") && (init?.method ?? "GET") === "GET") {
          return Response.json(source.answers, { headers: { "content-range": `0-${source.answers.length - 1}/${source.answers.length}` } });
        }
        if (pathname.includes("/storage/v1/object/") && pathname.endsWith("-straight.jpg")) {
          return new Response(new Uint8Array(straight), { headers: { "content-type": "image/jpeg" } });
        }
        throw Error("Unexpected fixture database request");
      } },
    });
    const adapter = scanMarkingStore(db);
    const ref = { parent: source.frame.photo.parent_id, photo: source.frame.photo.id };
    const frame = await adapter.frame(ref);
    if (!frame || frame.pageNumber !== Number(page)) throw Error(`Could not bind private page ${page}`);
    if (replay.baseline) {
      const { first: archived, pendingQuestion, expectedIssue } = replay.baseline;
      const answer = expectedItems(frame).find(item => item.number === pendingQuestion);
      const baseline = readMarkingOutput(frame, archived);
      const observation = baseline.find(o => o.identity.itemId === answer?.identity.itemId);
      expect(observation).toMatchObject({ state: "pending", result: null, issue: expectedIssue });
      expect(unsureItems(baseline, frame)).toContain(answer!.identity.itemId);
      baselineRows.push(`| ${page} | ${pendingQuestion} | ${cell(observation?.regions.map(r => r.text ?? "?").join("; "))} | ${expectedIssue} | Eligible for second look |`);
    }
    const store = new Store(frame);
    store.image = () => adapter.image(ref);
    Object.assign(store, { cropReach: adapter.cropReach, greyRaster: adapter.greyRaster });
    store.prices.set(MARKING_ESCALATION_MODEL, 35_000);
    const status = await runScanMarking(store, ref, "private-replay", first, () => new Date().toISOString(), { escalate });
    const readings = new Map(store.jobs.get(ref.photo)?.extraction?.map(o => [o.identity.itemId, o]));
    const items = new Map(expectedItems(frame).map(e => [e.number, e]));
    if (items.size !== truth.length || new Set(truth.map(q => q.question)).size !== items.size ||
        truth.some(q => !items.has(q.question))) throw Error(`Private page ${page} expectations do not cover the bound items`);
    for (const sample of truth) {
      const item = items.get(sample.question);
      const observation = item && readings.get(item.identity.itemId);
      const review = observation?.state === "pending" && observation.issue === "overwritten";
      const sameText = sample.read === null || sample.read.every((text, i) => observation?.regions[i]?.text === text);
      const pass = (observation?.result === sample.result && sameText) || (sample.reviewAllowed && review);
      if (pass) passed++;
      const marked = observation?.result ?? (observation ? "review" : "unread");
      const note = observation?.issue ?? (status === "finished" ? "" : status);
      const expected = sample.reviewAllowed ? `${sample.result} or overwrite review` : sample.result;
      rows.push(`| ${page} | ${sample.question} | ${cell(sample.key)} | ${cell(sample.written)} | ${cell(observation?.regions.map(r => r.text ?? "?").join("; "))} | ${marked} | ${expected} | ${pass ? "PASS" : "FAIL"} | ${cell(replay.source)} | ${note} |`);
    }
  }
  await writeFile(resolve(dir, "offline-replay.md"), [
    "# Private scan marking rerun",
    "",
    `${started}. ${passed}/${total} questions matched.`,
    "Offline replay of recorded or transcribed inputs. No model calls were made.",
    "",
    "| Page | Q | Key | Written | Read | Mark | Expected | Result | Input | Note |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Archived readings before annotation",
    "",
    "| Page | Q | Archived read | Issue | Routing |",
    "|---|---|---|---|---|",
    ...baselineRows,
    "",
  ].join("\n"), { mode: 0o600 });
  expect(passed).toBe(total);
}, 900_000);
