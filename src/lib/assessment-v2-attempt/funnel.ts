import type { PlacementStatus } from "@/lib/assessment-v2";
import { track as defaultTrack } from "@/lib/track";

export const PLACEMENT_FUNNEL_EVENTS = {
  testStarted: "placement_test_started",
  testFinished: "placement_test_finished",
  questionsAsked: "placement_questions_asked",
  earlySign: "placement_early_sign",
  emailEntered: "placement_email_entered",
  testFlagged: "placement_test_flagged",
} as const;

export type PlacementFunnelEvent = (typeof PLACEMENT_FUNNEL_EVENTS)[keyof typeof PLACEMENT_FUNNEL_EVENTS];

export type FunnelChannel = "computer" | "phone";
export type FlaggedStatus = "gated" | "noted";
export type EmailSource = "code" | "account";

export interface PlacementFunnelProps {
  placement_test_started: { channel: FunnelChannel };
  placement_test_finished: { channel: FunnelChannel; status: PlacementStatus };
  placement_questions_asked: { channel: FunnelChannel; count: number };
  placement_early_sign: { channel: FunnelChannel };
  placement_email_entered: { channel: FunnelChannel; src: EmailSource };
  placement_test_flagged: { status: FlaggedStatus };
}

export const MAX_FUNNEL_QUESTIONS = 400;

type Check = (value: unknown) => boolean;
const oneOf = (...values: readonly string[]): Check => (value) => typeof value === "string" && values.includes(value);
const CHANNEL = oneOf("computer", "phone");
const QUESTION_COUNT: Check = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_FUNNEL_QUESTIONS;

const SCHEMA: { readonly [E in PlacementFunnelEvent]: { readonly [K in keyof PlacementFunnelProps[E]]: Check } } = {
  placement_test_started: { channel: CHANNEL },
  placement_test_finished: { channel: CHANNEL, status: oneOf("placed", "early-sign", "clear") },
  placement_questions_asked: { channel: CHANNEL, count: QUESTION_COUNT },
  placement_early_sign: { channel: CHANNEL },
  placement_email_entered: { channel: CHANNEL, src: oneOf("code", "account") },
  placement_test_flagged: { status: oneOf("gated", "noted") },
};

export const PLACEMENT_FUNNEL_FIELDS = Object.fromEntries(Object.entries(SCHEMA).map(([event, fields]) => [event, Object.keys(fields)])) as Record<PlacementFunnelEvent, string[]>;

export const FUNNEL_FORBIDDEN_KEYS = [
  "email", "parentId", "parent_id", "parentName", "name", "firstName", "childName", "childId", "child_id", "phone", "postal", "postalCode",
  "province", "country", "subdivision", "region", "grade", "schoolGrade", "school_grade", "attemptId", "attempt_id", "workingLevel", "levelId",
  "level", "topicId", "start", "token",
] as const;
const FORBIDDEN = new Set<string>(FUNNEL_FORBIDDEN_KEYS.map((key) => key.toLowerCase()));

export const isPlacementFunnelEvent = (event: unknown): event is PlacementFunnelEvent =>
  typeof event === "string" && Object.hasOwn(SCHEMA, event);

export function placementFunnelProps<E extends PlacementFunnelEvent>(event: E, input: unknown): PlacementFunnelProps[E] | null;
export function placementFunnelProps(event: unknown, input: unknown): Record<string, string | number> | null;
export function placementFunnelProps(event: unknown, input: unknown): Record<string, string | number> | null {
  if (!isPlacementFunnelEvent(event) || typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const fields: Record<string, Check> = SCHEMA[event];
  const out: Record<string, string | number> = {};
  for (const [key, check] of Object.entries(fields)) {
    if (FORBIDDEN.has(key.toLowerCase())) return null;
    const value = (input as Record<string, unknown>)[key];
    if (!check(value)) return null;
    out[key] = value as string | number;
  }
  return out;
}

export interface FunnelMarks { getItem(key: string): string | null; setItem(key: string, value: string): void }

export interface PlacementFunnelDeps {
  track: (event: string, props: Record<string, unknown>) => void;
  marks?: () => FunnelMarks | null;
}

const MARK_PREFIX = "unica.funnel.";

function browserMarks(): FunnelMarks | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function createPlacementFunnel(deps: PlacementFunnelDeps) {
  const sent = new Set<string>();
  const marks = deps.marks ?? browserMarks;

  const seen = (key: string) => {
    if (sent.has(key)) return true;
    try {
      return marks()?.getItem(MARK_PREFIX + key) === "1";
    } catch {
      return false;
    }
  };
  const remember = (key: string) => {
    sent.add(key);
    try {
      marks()?.setItem(MARK_PREFIX + key, "1");
    } catch {
    }
  };

  function emit<E extends PlacementFunnelEvent>(event: E, props: PlacementFunnelProps[E], once: string): boolean {
    const clean = placementFunnelProps(event, props);
    if (!clean || !once) return false;
    const key = `${event}:${once}`;
    if (seen(key)) return false;
    remember(key);
    try {
      deps.track(event, clean);
    } catch {
    }
    return true;
  }

  return {
    emit,
    reset: () => sent.clear(),
    started: (once: string, channel: FunnelChannel) => emit(PLACEMENT_FUNNEL_EVENTS.testStarted, { channel }, once),
    finished(once: string, channel: FunnelChannel, done: { status: PlacementStatus; answeredCount: number }) {
      emit(PLACEMENT_FUNNEL_EVENTS.testFinished, { channel, status: done.status }, once);
      emit(PLACEMENT_FUNNEL_EVENTS.questionsAsked, { channel, count: done.answeredCount }, once);
      if (done.status === "early-sign") emit(PLACEMENT_FUNNEL_EVENTS.earlySign, { channel }, once);
    },
    emailEntered: (once: string, channel: FunnelChannel, src: EmailSource) => emit(PLACEMENT_FUNNEL_EVENTS.emailEntered, { channel, src }, once),
    flagged: (once: string, status: FlaggedStatus) => emit(PLACEMENT_FUNNEL_EVENTS.testFlagged, { status }, once),
  };
}

export type PlacementFunnel = ReturnType<typeof createPlacementFunnel>;

export const placementFunnel: PlacementFunnel = createPlacementFunnel({ track: (event, props) => defaultTrack(event, props) });

export const channelOf = (phone: boolean): FunnelChannel => (phone ? "phone" : "computer");
