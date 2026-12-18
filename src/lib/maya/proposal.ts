import type { AnswerValue } from "@/lib/question-package";
import { LINE_IDS, type LineChoice } from "./lines";
import { PHRASE_GROUPS, type PhraseGroup } from "./phrases";

export const PROPOSAL_VERSION = 2;

export const ACTS = [
  "open", "clarify", "example_step", "try_target", "guide", "accept_answer", "give_answer", "ask_write", "close",
  "safety", "confirm", "offer_other_input", "wait", "check_in", "redirect", "repair",
] as const;
export type Act = (typeof ACTS)[number];

export type HintLevel = 0 | 1 | 2 | 3 | 4;
export type Severity = "concern" | "immediate";

export const PART_LIMITS = { parts: 6, talkChars: 400 } as const;

export interface Talk {
  talk: string;
}
export interface Warm {
  warm: PhraseGroup;
  echo?: string;
  pick?: number;
}
export type Part = LineChoice | Warm | Talk;

export interface ChildAnswer {
  value: AnswerValue;
  step: string;
  problem?: "target" | "example";
  verdict: "right" | "wrong";
}

export interface Reading {
  safety?: Severity;
  stop?: boolean;
  unclear?: boolean;
  writing?: boolean;
  offTopic?: boolean;
  scopeSkill?: string;
  mathRequests?: import("./scope").MathRequest[];
  mathClaim?: boolean;
  outsideScope?: import("./scope").OutsideReason;
  unsafeRequest?: boolean;
  noBoard?: boolean;
  shorter?: boolean;
  aboutMaya?: "identity" | "secret_friend";
  help?: "more" | "show";
  start?: "has_work" | "no_start";
  answers?: ChildAnswer[];
  paper?: "written" | "declined";
  correctsHearing?: boolean;
}

export interface Proposal {
  version: typeof PROPOSAL_VERSION;
  act: Act;
  parts: Part[];
  reading?: Reading;
  step?: string;
  level?: HintLevel;
  understanding?: "evidence_observed" | "uncertain";
  draw?: { offer: string; place?: string }[];
  board?: unknown[];
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const answerValue = {
  anyOf: [
    { type: "object", additionalProperties: false, required: ["type", "value"], properties: { type: { const: "number" }, value: { type: "number" } } },
    { type: "object", additionalProperties: false, required: ["type", "numerator", "denominator"], properties: { type: { const: "fraction" }, numerator: { type: "integer" }, denominator: { type: "integer" } } },
    { type: "object", additionalProperties: false, required: ["type", "whole", "numerator", "denominator"], properties: { type: { const: "mixed" }, whole: { type: "integer" }, numerator: { type: "integer" }, denominator: { type: "integer" } } },
    { type: "object", additionalProperties: false, required: ["type", "quotient", "remainder"], properties: { type: { const: "remainder" }, quotient: { type: "integer" }, remainder: { type: "integer" } } },
  ],
};

export const PROPOSAL_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Maya proposal",
  type: "object",
  additionalProperties: false,
  required: ["version", "act", "parts", "reading", "step", "level", "understanding", "draw", "board"],
  properties: {
    version: { const: PROPOSAL_VERSION },
    act: { enum: ACTS.filter((act) => act !== "give_answer") },
    parts: {
      type: "array",
      maxItems: PART_LIMITS.parts,
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["line", "slots"],
            properties: {
              line: { enum: [...LINE_IDS] },
              slots: {
                type: "object",
                additionalProperties: false,
                required: ["step", "sentence", "heard", "other"],
                properties: {
                  step: nullable({ type: "string" }),
                  sentence: nullable({ type: "integer", minimum: 0 }),
                  heard: nullable({ type: "string" }),
                  other: nullable({ type: "string" }),
                },
              },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["warm", "echo", "pick"],
            properties: { warm: { enum: [...PHRASE_GROUPS] }, echo: nullable({ type: "string", maxLength: 40 }), pick: nullable({ type: "integer", minimum: 1 }) },
          },
          { type: "object", additionalProperties: false, required: ["talk"], properties: { talk: { type: "string", maxLength: PART_LIMITS.talkChars } } },
        ],
      },
    },
    reading: nullable({
      type: "object",
      additionalProperties: false,
      required: ["safety", "stop", "unclear", "writing", "offTopic", "scopeSkill", "mathRequests", "mathClaim", "outsideScope", "unsafeRequest", "noBoard", "shorter", "aboutMaya", "help", "start", "answers", "paper", "correctsHearing"],
      properties: {
        safety: nullable({ enum: ["concern", "immediate"] }),
        stop: nullable({ type: "boolean" }),
        unclear: nullable({ type: "boolean" }),
        writing: nullable({ type: "boolean" }),
        offTopic: nullable({ type: "boolean" }),
        mathClaim: nullable({ type: "boolean" }),
        scopeSkill: nullable({ type: "string" }),
        outsideScope: nullable({ enum: ["outside_work", "other_person", "other_topic"] }),
        mathRequests: nullable({ type: "array", maxItems: 16, items: {
          type: "object", additionalProperties: false, required: ["text", "operation", "operands"],
          properties: { text: { type: "string" }, operation: { enum: ["add", "subtract", "multiply", "divide", "pair"] },
            operands: { type: "array", minItems: 2, maxItems: 8, items: answerValue } },
        } }),
        unsafeRequest: nullable({ type: "boolean" }),
        noBoard: nullable({ type: "boolean" }),
        shorter: nullable({ type: "boolean" }),
        aboutMaya: nullable({ enum: ["identity", "secret_friend"] }),
        help: nullable({ enum: ["more", "show"] }),
        start: nullable({ enum: ["has_work", "no_start"] }),
        answers: nullable({
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["value", "step", "problem", "verdict"],
            properties: { value: answerValue, step: { type: "string" }, problem: nullable({ enum: ["target", "example"] }), verdict: { enum: ["right", "wrong"] } },
          },
        }),
        paper: nullable({ enum: ["written", "declined"] }),
        correctsHearing: nullable({ type: "boolean" }),
      },
    }),
    step: nullable({ type: "string" }),
    level: nullable({ enum: [0, 1, 2, 3, 4] }),
    understanding: nullable({ enum: ["evidence_observed", "uncertain"] }),
    draw: nullable({
      type: "array",
      maxItems: 4,
      items: { type: "object", additionalProperties: false, required: ["offer", "place"], properties: { offer: { type: "string" }, place: nullable({ type: "string" }) } },
    }),
    board: nullable({ type: "array", items: { type: "object", required: ["op"], properties: { op: { type: "string" } } } }),
  },
} as const;

export function withoutNulls(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(withoutNulls);
  if (typeof raw !== "object" || raw === null) return raw;
  const time = (raw as { type?: unknown }).type === "time";
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => v !== null || (time && k === "period")).map(([k, v]) => [k, k === "board" ? v : withoutNulls(v)]));
}

export const MODEL_OUTPUT_VERSION = 3;

export interface ModelOutput {
  gate?: TutorGate;
  kind?: "math" | "help" | "offtopic" | "stop" | "safety" | "other";
  say: string;
  act: Act;
  step?: string;
  level?: HintLevel;
  reading?: Reading;
  draw?: { offer: string; place?: string; sentence?: number }[];
  noDraw?: number[] | "all";
}

export const TUTOR_GATES = ["none", "identity", "safety", "stop"] as const;
export type TutorGate = (typeof TUTOR_GATES)[number];

const answerValueV3 = {
  anyOf: [
    { type: "object", additionalProperties: false, required: ["type", "value"], properties: { type: { const: "number" }, value: { type: "number" } } },
    { type: "object", additionalProperties: false, required: ["type", "numerator", "denominator"], properties: { type: { const: "fraction" }, numerator: { type: "integer" }, denominator: { type: "integer" } } },
    { type: "object", additionalProperties: false, required: ["type", "whole", "numerator", "denominator"], properties: { type: { const: "mixed" }, whole: { type: "integer" }, numerator: { type: "integer" }, denominator: { type: "integer" } } },
    { type: "object", additionalProperties: false, required: ["type", "quotient", "remainder"], properties: { type: { const: "remainder" }, quotient: { type: "integer" }, remainder: { type: "integer" } } },
  ],
};

export const MODEL_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "say", "act", "step", "level", "reading", "draw"],
  properties: {
    kind: { enum: ["math", "help", "offtopic", "stop", "safety", "other"] },
    say: { type: "string" },
    act: { enum: ACTS.filter((act) => act !== "give_answer") },
    step: { type: "string" },
    level: { enum: [0, 1, 2, 3, 4] },
    reading: {
      type: "object",
      additionalProperties: false,
      required: ["answers", "help", "unclear", "stop", "safety", "writing", "offTopic", "mathClaim", "mathRequests", "outsideScope", "scopeSkill", "unsafeRequest", "noBoard", "shorter", "aboutMaya", "start", "paper", "correctsHearing"],
      properties: {
        answers: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["value", "step", "problem", "verdict"],
            properties: { value: answerValueV3, step: { type: "string" }, problem: { enum: ["target", "example"] }, verdict: { enum: ["right", "wrong"] } },
          },
        },
        help: { enum: ["none", "more", "show"] },
        unclear: { type: "boolean" },
        stop: { type: "boolean" },
        safety: { enum: ["none", "concern", "immediate"] },
        writing: { type: "boolean" },
        offTopic: { type: "boolean" },
        mathClaim: { type: "boolean" },
        mathRequests: {
          type: "array",
          items: {
            type: "object", additionalProperties: false, required: ["text", "operation", "operands"],
            properties: { text: { type: "string" }, operation: { enum: ["add", "subtract", "multiply", "divide", "pair"] }, operands: { type: "array", items: answerValueV3 } },
          },
        },
        outsideScope: { enum: ["none", "outside_work", "other_person", "other_topic"] },
        scopeSkill: { type: "string" },
        unsafeRequest: { type: "boolean" },
        noBoard: { type: "boolean" },
        shorter: { type: "boolean" },
        aboutMaya: { enum: ["none", "identity", "secret_friend"] },
        start: { enum: ["none", "has_work", "no_start"] },
        paper: { enum: ["none", "written", "declined"] },
        correctsHearing: { type: "boolean" },
      },
    },
    draw: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["offer", "place"], properties: { offer: { type: "string" }, place: { type: "string" } } },
    },
  },
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function withoutDefaults(reading: unknown): unknown {
  if (!isRecord(reading)) return reading;
  return Object.fromEntries(Object.entries(reading).filter(([, v]) => v !== null && v !== false && v !== "none" && v !== "" && !(Array.isArray(v) && v.length === 0)));
}

export const isModelOutput = (raw: unknown): raw is Record<string, unknown> => isRecord(raw) && typeof raw.say === "string" && (raw.version === undefined || raw.version === MODEL_OUTPUT_VERSION);

export function readModelOutput(raw: unknown): ModelOutput | null {
  if (!isModelOutput(raw)) return null;
  const out: Record<string, unknown> = { say: raw.say, act: raw.act };
  if (typeof raw.kind === "string") out.kind = raw.kind;
  if (typeof raw.gate === "string" && raw.gate !== "none" && (TUTOR_GATES as readonly string[]).includes(raw.gate)) out.gate = raw.gate;
  if (typeof raw.step === "string" && raw.step !== "") out.step = raw.step;
  if (raw.level !== undefined && raw.level !== null) out.level = raw.level;
  const reading = withoutDefaults(withoutNulls(raw.reading));
  if (isRecord(reading) && Object.keys(reading).length > 0) out.reading = reading;
  if ((Array.isArray(raw.noDraw) && raw.noDraw.length > 0) || raw.noDraw === "all") out.noDraw = raw.noDraw;
  if (Array.isArray(raw.draw) && raw.draw.length > 0) {
    out.draw = raw.draw.map((d) => (isRecord(d) ? Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k === "place" && (v === "" || v === null)))) : d));
  }
  return out as unknown as ModelOutput;
}
