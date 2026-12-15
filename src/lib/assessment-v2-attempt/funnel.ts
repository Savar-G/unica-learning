// The launch funnel of the v2 placement test (UNI-332, A27): six events, sent once each through track(), so they go to
// PostHog only after the visitor accepted analytics (src/lib/track.ts and analytics.ts drop them otherwise) and pass the
// analytics prop allowlist there too. This file is a second, stricter allowlist: each event has its own fields, each
// field its own values, and anything else is dropped before track() sees it. No event ever carries a parent detail (no
// email, name, phone, postal code, region, parent id) or a child detail (no grade, name, child id, attempt id, level).
// The attempt id is used only in this browser to send each event once per test; it never leaves the page.
//
// Events and their only props:
//   placement_test_started    channel                 the attempt started (Rules: "I understand")
//   placement_test_finished   channel, status         the last answer finished the test (status placed, early-sign or clear)
//   placement_questions_asked channel, count          how many placement questions the finished test asked
//   placement_early_sign      channel                 the finished test ended with an early sign (PlacementStatus "early-sign")
//   placement_email_entered   channel, src            the parent gave an email on the End screen (src code: typed and sent a
//                                                     code; account: a signed-in parent's own address). Never the address.
//   placement_test_flagged    status                  the report shows the rushed notice for a finished test (status gated:
//                                                     the "Take your time" gate covers it; noted: a caution beside it)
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

/** The device the test ran on: the phone layout or the computer one. Never the device itself. */
export type FunnelChannel = "computer" | "phone";
export type FlaggedStatus = "gated" | "noted";
export type EmailSource = "code" | "account";

/** The exact props of each event. */
export interface PlacementFunnelProps {
  placement_test_started: { channel: FunnelChannel };
  placement_test_finished: { channel: FunnelChannel; status: PlacementStatus };
  placement_questions_asked: { channel: FunnelChannel; count: number };
  placement_early_sign: { channel: FunnelChannel };
  placement_email_entered: { channel: FunnelChannel; src: EmailSource };
  placement_test_flagged: { status: FlaggedStatus };
}

/** A test never asks more questions than this; a larger count is not a question count and is dropped. */
export const MAX_FUNNEL_QUESTIONS = 400;

type Check = (value: unknown) => boolean;
const oneOf = (...values: readonly string[]): Check => (value) => typeof value === "string" && values.includes(value);
const CHANNEL = oneOf("computer", "phone");
const QUESTION_COUNT: Check = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_FUNNEL_QUESTIONS;

/** Every field an event may carry, and the values it may take. All fields are required. */
const SCHEMA: { readonly [E in PlacementFunnelEvent]: { readonly [K in keyof PlacementFunnelProps[E]]: Check } } = {
  placement_test_started: { channel: CHANNEL },
  placement_test_finished: { channel: CHANNEL, status: oneOf("placed", "early-sign", "clear") },
  placement_questions_asked: { channel: CHANNEL, count: QUESTION_COUNT },
  placement_early_sign: { channel: CHANNEL },
  placement_email_entered: { channel: CHANNEL, src: oneOf("code", "account") },
  placement_test_flagged: { status: oneOf("gated", "noted") },
};

/** Each event's field names, as analytics.ts's last gate keeps them (FUNNEL_EVENT_PROPS; funnel.test.ts checks they match). */
export const PLACEMENT_FUNNEL_FIELDS = Object.fromEntries(Object.entries(SCHEMA).map(([event, fields]) => [event, Object.keys(fields)])) as Record<PlacementFunnelEvent, string[]>;

/**
 * Keys that name a parent or a child detail. The schema already leaves them out; they are listed so the tests can show
 * that no event schema ever names one, and so a future field with one of these names is refused outright.
 */
export const FUNNEL_FORBIDDEN_KEYS = [
  "email", "parentId", "parent_id", "parentName", "name", "firstName", "childName", "childId", "child_id", "phone", "postal", "postalCode",
  "province", "country", "subdivision", "region", "grade", "schoolGrade", "school_grade", "attemptId", "attempt_id", "workingLevel", "levelId",
  "level", "topicId", "start", "token",
] as const;
const FORBIDDEN = new Set<string>(FUNNEL_FORBIDDEN_KEYS.map((key) => key.toLowerCase()));

export const isPlacementFunnelEvent = (event: unknown): event is PlacementFunnelEvent =>
  typeof event === "string" && Object.hasOwn(SCHEMA, event);

/**
 * The props an event may send, from any input: only the event's own fields with a valid value, never a forbidden key.
 * Null when the event is unknown or a required field is missing or invalid, so nothing is sent.
 */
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

/** Where sent markers live for this tab, so a reload does not send an event of the same test again. Best effort. */
export interface FunnelMarks { getItem(key: string): string | null; setItem(key: string, value: string): void }

export interface PlacementFunnelDeps {
  track: (event: string, props: Record<string, unknown>) => void;
  /** sessionStorage in the browser; null where it cannot be read. */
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

/** A funnel that sends each event once per `once` key (a test's attempt id, kept in this browser only). */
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
      // A tab that cannot store the mark still sends once per page.
    }
  };

  /** Sends the event when its props pass the schema and it was not sent for `once` before; true when it was sent. */
  function emit<E extends PlacementFunnelEvent>(event: E, props: PlacementFunnelProps[E], once: string): boolean {
    const clean = placementFunnelProps(event, props);
    if (!clean || !once) return false;
    const key = `${event}:${once}`;
    if (seen(key)) return false;
    remember(key);
    try {
      deps.track(event, clean);
    } catch {
      // Analytics never stops the test.
    }
    return true;
  }

  return {
    emit,
    /** Forgets what this page sent (tests only; the tab's markers stay where the caller left them). */
    reset: () => sent.clear(),
    started: (once: string, channel: FunnelChannel) => emit(PLACEMENT_FUNNEL_EVENTS.testStarted, { channel }, once),
    /** The test finished in this tab: finished, the questions asked, and an early sign when there was one. */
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

/** The page's funnel, over the consent-gated track(). */
export const placementFunnel: PlacementFunnel = createPlacementFunnel({ track: (event, props) => defaultTrack(event, props) });

export const channelOf = (phone: boolean): FunnelChannel => (phone ? "phone" : "computer");
