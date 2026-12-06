import { afterEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { createReadingState, REPORT_OPENERS, REPORT_SECTIONS, sectionQualifies, TIME_CAP_SECONDS } from "@/lib/report-reading";

function setup(reportKey: string | null = "key-1") {
  const sent: Array<{ event: string; props: Record<string, unknown>; beacon: boolean }> = [];
  const clock = { at: 0 };
  const state = createReadingState({
    track: (event, props, options) => sent.push({ event, props, beacon: options?.beacon === true }),
    now: () => clock.at,
    status: "placed",
    reportKey,
  });
  return { state, sent, clock };
}

afterEach(() => undefined);

describe("report reading events", () => {
  it("sends each section once, with the status and key, and ignores unknown names", () => {
    const { state, sent } = setup();
    for (const name of ["found", "found", "reach", "not-a-section"]) state.sectionSeen(name);
    expect(sent.map((e) => e.props.section)).toEqual(["found", "reach"]);
    expect(sent[0]).toMatchObject({ event: "report_section_seen", props: { status: "placed", report_key: "key-1" } });
  });

  it("leaves the key out when the page has none", () => {
    const { state, sent } = setup(null);
    state.printed();
    expect(sent[0].props).toEqual({ status: "placed" });
  });

  it("counts an opener once per page view and only the known openers", () => {
    const { state, sent } = setup();
    for (const name of ["question", "question", "workbook-viewer", "something-else"]) state.opened(name);
    expect(sent.map((e) => [e.event, e.props.section])).toEqual([["report_section_opened", "question"], ["report_section_opened", "workbook-viewer"]]);
  });

  it("sends 25, 50, 75 and 100 once each, in order, even when a jump skips several", () => {
    const { state, sent } = setup();
    state.scrolled(10);
    state.scrolled(60);
    state.scrolled(30);
    state.scrolled(100);
    state.scrolled(100);
    expect(sent.map((e) => e.props.depth)).toEqual([25, 50, 75, 100]);
  });

  it("sends the visible seconds as the page hides, with a beacon, and sends nothing for a blink", () => {
    const { state, sent, clock } = setup();
    state.show();
    clock.at = 400;
    state.hide();
    expect(sent).toEqual([]);
    state.show();
    clock.at = 400 + 42_400;
    state.hide();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "report_time_on_page", props: { seconds: 42 }, beacon: true });
  });

  it("does not count hidden time or send twice for one hide", () => {
    const { state, sent, clock } = setup();
    state.show();
    clock.at = 10_000;
    state.hide();
    clock.at = 500_000;
    state.hide();
    state.show();
    clock.at = 505_000;
    state.hide();
    expect(sent.map((e) => e.props.seconds)).toEqual([10, 5]);
  });

  it("never sends more than the cap in all, however the visits are cut up", () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 400_000 }), { maxLength: 12 }), (spans) => {
      const { state, sent, clock } = setup();
      for (const span of spans) {
        state.show();
        clock.at += span;
        state.hide();
        clock.at += 1000;
      }
      const total = sent.reduce((sum, e) => sum + (e.props.seconds as number), 0);
      expect(total).toBeLessThanOrEqual(TIME_CAP_SECONDS);
    }));
  });

  it("reports print requests and retake clicks each time, with no extra fields", () => {
    const { state, sent } = setup();
    state.printed();
    state.retakeClicked();
    expect(sent.map((e) => [e.event, Object.keys(e.props).sort()])).toEqual([
      ["report_print_requested", ["report_key", "status"]],
      ["report_retake_clicked", ["report_key", "status"]],
    ]);
  });

  it("names every section and opener with a short, plain word", () => {
    for (const name of [...REPORT_SECTIONS, ...REPORT_OPENERS]) expect(name).toMatch(/^[a-z-]{1,40}$/);
  });
});

describe("sectionQualifies", () => {
  const viewport = 800;

  it("takes a tenth of a section, or two fifths of the screen of a longer one", () => {
    expect(sectionQualifies({ top: 780, bottom: 1380 }, viewport)).toBe(false);
    expect(sectionQualifies({ top: 700, bottom: 1300 }, viewport)).toBe(true);
    expect(sectionQualifies({ top: 400, bottom: 1000 }, viewport)).toBe(true);
    // Twelve screens tall: a tenth is never visible at once, a screen of it is.
    expect(sectionQualifies({ top: -2000, bottom: -2000 + 12 * viewport }, viewport)).toBe(true);
    expect(sectionQualifies({ top: 790, bottom: 790 + 12 * viewport }, viewport)).toBe(false);
  });

  it("is false for a section out of view or with no height", () => {
    expect(sectionQualifies({ top: 900, bottom: 1500 }, viewport)).toBe(false);
    expect(sectionQualifies({ top: -900, bottom: -100 }, viewport)).toBe(false);
    expect(sectionQualifies({ top: 100, bottom: 100 }, viewport)).toBe(false);
  });
});

describe("time on page and consent", () => {
  function consented(initial: boolean) {
    const sent: Array<{ event: string; props: Record<string, unknown> }> = [];
    const clock = { at: 0 };
    const consent = { on: initial };
    const state = createReadingState({
      track: (event, props) => sent.push({ event, props }), now: () => clock.at, status: "placed", allowed: () => consent.on,
    });
    return { state, sent, clock, consent };
  }

  it("charges the cap only for stretches where analytics was allowed", () => {
    const { state, sent, clock, consent } = consented(false);
    state.show();
    clock.at = (TIME_CAP_SECONDS + 100) * 1000;
    consent.on = true;
    state.consentChanged();
    clock.at += 30_000;
    state.hide();
    expect(sent).toEqual([{ event: "report_time_on_page", props: { status: "placed", seconds: 30 } }]);
  });

  it("keeps the cap across the allowed stretches, and sends nothing for a denied page", () => {
    const { state, sent, clock } = consented(true);
    for (let visit = 0; visit < 3; visit++) {
      state.show();
      clock.at += 400_000;
      state.hide();
    }
    expect(sent.map(({ props }) => props.seconds)).toEqual([400, 200]);

    const denied = consented(false);
    denied.state.show();
    denied.clock.at = 90_000;
    denied.state.hide();
    expect(denied.sent).toEqual([]);
  });

  it("drops the time on screen when analytics is withdrawn, without replaying it", () => {
    const { state, sent, clock, consent } = consented(true);
    state.show();
    clock.at = 20_000;
    consent.on = false;
    state.consentChanged();
    clock.at = 50_000;
    state.hide();
    expect(sent).toEqual([]);
  });
});
