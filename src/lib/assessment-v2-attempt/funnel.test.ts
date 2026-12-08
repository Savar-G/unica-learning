import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { FUNNEL_EVENT_PROPS, sanitizeProps } from "@/lib/analytics";
import {
  createPlacementFunnel, FUNNEL_FORBIDDEN_KEYS, isPlacementFunnelEvent, MAX_FUNNEL_QUESTIONS, PLACEMENT_FUNNEL_EVENTS, PLACEMENT_FUNNEL_FIELDS, placementFunnelProps,
  type FunnelMarks, type PlacementFunnelEvent,
} from "./funnel";

// The launch funnel (UNI-332): six events, each once per test, each with its own few fields, never a parent detail and
// never a child's grade. All values are invented.
const ATTEMPT = "11111111-2222-4333-8444-555555555555";
const ALL = Object.values(PLACEMENT_FUNNEL_EVENTS);
/** Everything a caller might wrongly pass along: parent details, child details and ids. */
const LEAKY = {
  email: "parent@example.com", parentId: "p-1", parent_id: "p-1", parentName: "Pat Example", name: "Sam", firstName: "Sam", childName: "Sam",
  childId: "c-1", phone: "604-555-0100", postal: "V5K 0A1", postalCode: "V5K 0A1", province: "BC", country: "CA", subdivision: "BC", region: "BC",
  grade: 5, schoolGrade: 5, school_grade: 5, attemptId: ATTEMPT, workingLevel: "level-5", levelId: "level-5", level: "5", topicId: "5-3", token: "t".repeat(43),
};
const VALID: { [E in PlacementFunnelEvent]: Record<string, unknown> } = {
  placement_test_started: { channel: "computer" },
  placement_test_finished: { channel: "phone", status: "placed" },
  placement_questions_asked: { channel: "computer", count: 23 },
  placement_early_sign: { channel: "phone" },
  placement_email_entered: { channel: "computer", src: "code" },
  placement_test_flagged: { status: "gated" },
};

function memoryMarks(): FunnelMarks & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

function funnel(marks: FunnelMarks | null = memoryMarks()) {
  const track = vi.fn<(event: string, props: Record<string, unknown>) => void>();
  return { track, funnel: createPlacementFunnel({ track, marks: () => marks }) };
}

/** Every key and string value a sent event carried. */
const carried = (calls: [string, Record<string, unknown>][]) => calls.flatMap(([, props]) => Object.entries(props));

describe("the funnel's six events", () => {
  it("names exactly the six launch-gate events, in their own namespace", () => {
    expect(ALL).toEqual([
      "placement_test_started", "placement_test_finished", "placement_questions_asked", "placement_early_sign", "placement_email_entered", "placement_test_flagged",
    ]);
    // Never the v1 test's events, so the two funnels never mix.
    for (const event of ["test_start", "test_finish", "test_pace", "report_open"]) expect(isPlacementFunnelEvent(event)).toBe(false);
  });

  it("are the events analytics.ts's last gate knows, each with the same fields (PostHog drops anything else, UNI-332)", () => {
    expect(FUNNEL_EVENT_PROPS).toEqual(PLACEMENT_FUNNEL_FIELDS);
  });

  it.each(ALL)("keeps only the schema fields of %s, whatever else is passed", (event) => {
    expect(placementFunnelProps(event, { ...LEAKY, ...VALID[event] })).toEqual(VALID[event]);
  });

  it.each(ALL)("refuses %s when a required field is missing or invalid", (event) => {
    for (const key of Object.keys(VALID[event])) {
      const { [key]: _gone, ...rest } = VALID[event];
      void _gone;
      expect(placementFunnelProps(event, rest)).toBeNull();
      expect(placementFunnelProps(event, { ...VALID[event], [key]: "parent@example.com" })).toBeNull();
    }
  });

  it("refuses unknown events and inputs that are not objects", () => {
    expect(placementFunnelProps("placement_test_paused", { channel: "computer" })).toBeNull();
    expect(placementFunnelProps("placement_test_started", null)).toBeNull();
    expect(placementFunnelProps("placement_test_started", ["computer"])).toBeNull();
  });

  it("takes only a whole question count from 0 to the limit", () => {
    const asked = (count: unknown) => placementFunnelProps("placement_questions_asked", { channel: "phone", count });
    expect(asked(0)).toEqual({ channel: "phone", count: 0 });
    expect(asked(MAX_FUNNEL_QUESTIONS)).toEqual({ channel: "phone", count: MAX_FUNNEL_QUESTIONS });
    for (const bad of [-1, 2.5, MAX_FUNNEL_QUESTIONS + 1, Number.NaN, Infinity, "23", null]) expect(asked(bad)).toBeNull();
  });

  it.each(["placed", "early-sign", "clear"])("takes the finished status %s and nothing else", (status) => {
    expect(placementFunnelProps("placement_test_finished", { channel: "computer", status })).toEqual({ channel: "computer", status });
    expect(placementFunnelProps("placement_test_finished", { channel: "computer", status: "level-5" })).toBeNull();
  });

  it("never sends a parent detail or a child detail, for any input (property)", () => {
    const forbidden = new Set<string>(FUNNEL_FORBIDDEN_KEYS);
    fc.assert(fc.property(
      fc.constantFrom(...ALL),
      fc.dictionary(fc.constantFrom(...FUNNEL_FORBIDDEN_KEYS, "channel", "status", "count", "src"), fc.oneof(fc.string(), fc.integer(), fc.constant("parent@example.com"))),
      (event, input) => {
        const props = placementFunnelProps(event, { ...input, ...VALID[event] });
        expect(props).not.toBeNull();
        for (const [key, value] of Object.entries(props ?? {})) {
          expect(forbidden.has(key)).toBe(false);
          expect(String(value)).not.toContain("@");
        }
      },
    ));
  });

  it("names no forbidden key in any schema", () => {
    const fields = ALL.flatMap((event) => Object.keys(VALID[event]));
    expect(new Set(fields)).toEqual(new Set(["channel", "status", "count", "src"]));
    for (const key of FUNNEL_FORBIDDEN_KEYS) expect(fields).not.toContain(key);
  });

  it("sends only fields that the analytics allowlist passes as they are", () => {
    for (const event of ALL) expect(sanitizeProps(VALID[event])).toEqual(VALID[event]);
  });
});

describe("sending each event once per test", () => {
  it("sends started once, however often the start is reported", () => {
    const { track, funnel: f } = funnel();
    expect(f.started(ATTEMPT, "computer")).toBe(true);
    expect(f.started(ATTEMPT, "computer")).toBe(false);
    expect(f.started(ATTEMPT, "phone")).toBe(false);
    expect(track.mock.calls).toEqual([["placement_test_started", { channel: "computer" }]]);
  });

  it("sends finished and questions asked once for a placed test, with no early sign", () => {
    const { track, funnel: f } = funnel();
    f.finished(ATTEMPT, "phone", { status: "placed", answeredCount: 21 });
    f.finished(ATTEMPT, "phone", { status: "placed", answeredCount: 21 });
    expect(track.mock.calls).toEqual([
      ["placement_test_finished", { channel: "phone", status: "placed" }],
      ["placement_questions_asked", { channel: "phone", count: 21 }],
    ]);
  });

  it("adds the early sign once for a test that ended with one", () => {
    const { track, funnel: f } = funnel();
    f.finished(ATTEMPT, "computer", { status: "early-sign", answeredCount: 14 });
    f.finished(ATTEMPT, "computer", { status: "early-sign", answeredCount: 14 });
    expect(track.mock.calls.map(([event]) => event)).toEqual(["placement_test_finished", "placement_questions_asked", "placement_early_sign"]);
    expect(track.mock.calls[2]).toEqual(["placement_early_sign", { channel: "computer" }]);
  });

  it("sends email entered once per test, never the address", () => {
    const { track, funnel: f } = funnel();
    f.emailEntered(ATTEMPT, "computer", "code");
    f.emailEntered(ATTEMPT, "computer", "account");
    expect(track.mock.calls).toEqual([["placement_email_entered", { channel: "computer", src: "code" }]]);
  });

  it("sends flagged once per report, with the status only", () => {
    const { track, funnel: f } = funnel();
    f.flagged(ATTEMPT, "gated");
    f.flagged(ATTEMPT, "noted");
    expect(track.mock.calls).toEqual([["placement_test_flagged", { status: "gated" }]]);
  });

  it("counts each test apart", () => {
    const { track, funnel: f } = funnel();
    f.started("attempt-a", "computer");
    f.started("attempt-b", "phone");
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("does not send again after a reload in the same tab, and keeps no detail in the tab's marker", () => {
    const marks = memoryMarks();
    const first = funnel(marks);
    first.funnel.started(ATTEMPT, "computer");
    const reloaded = funnel(marks);
    reloaded.funnel.started(ATTEMPT, "computer");
    expect(first.track).toHaveBeenCalledOnce();
    expect(reloaded.track).not.toHaveBeenCalled();
    expect([...marks.items]).toEqual([[`unica.funnel.placement_test_started:${ATTEMPT}`, "1"]]);
  });

  it("still sends once per page when the tab's storage throws or is missing", () => {
    const throwing: FunnelMarks = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    for (const marks of [throwing, null]) {
      const { track, funnel: f } = funnel(marks);
      f.started(ATTEMPT, "phone");
      f.started(ATTEMPT, "phone");
      expect(track).toHaveBeenCalledOnce();
    }
  });

  it("never lets a failing track stop the test", () => {
    const f = createPlacementFunnel({ track: () => { throw new Error("analytics down"); }, marks: () => null });
    expect(() => f.finished(ATTEMPT, "computer", { status: "clear", answeredCount: 30 })).not.toThrow();
  });

  it("sends nothing without a once key or with an invalid count", () => {
    const { track, funnel: f } = funnel();
    expect(f.started("", "computer")).toBe(false);
    f.finished(ATTEMPT, "computer", { status: "clear", answeredCount: -3 });
    expect(track.mock.calls).toEqual([["placement_test_finished", { channel: "computer", status: "clear" }]]);
  });

  it("carries no parent detail and no child grade across a whole funnel", () => {
    const { track, funnel: f } = funnel();
    f.started(ATTEMPT, "phone");
    f.finished(ATTEMPT, "phone", { status: "early-sign", answeredCount: 18 });
    f.emailEntered(ATTEMPT, "phone", "code");
    f.flagged(ATTEMPT, "noted");
    expect(track).toHaveBeenCalledTimes(6);
    for (const [key, value] of carried(track.mock.calls)) {
      expect(["channel", "status", "count", "src"]).toContain(key);
      expect(String(value)).not.toMatch(/@|grade|level|1111/i);
    }
  });
});
