import { describe, expect, it } from "vitest";
import { incidentExit, incidentReport, incidentRows, incidentText, type IncidentSignal } from "@/lib/maya-incident";

const NOW = Date.parse("2026-12-27T20:00:00Z");
const OLD = "1111111aaaaaaa", NEW = "2222222bbbbbbb";
const healthy = { childTurns: 6, mayaTurns: 7, replyMedianMs: 620, wordsP95Ms: 1400, unheard: 0, modelErrors: 0 };

const row = (index: number, numbers: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  timestamp: new Date(NOW - (60 - index) * 600_000).toISOString(), product_event: "maya.live_report", component: "maya-voice",
  "sentry.environment": "production", "sentry.release": OLD, callId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, ...healthy, ...numbers, ...extra,
});
const rowsOf = (pattern: string, numbers: Record<string, unknown>, extra: (index: number) => Record<string, unknown> = () => ({})) =>
  [...pattern].map((mark, i) => row(i, mark === "x" ? numbers : {}, extra(i)));
const read = (rows: readonly unknown[]) => incidentReport(rows, { now: NOW });
const signal = (rows: readonly unknown[], key: IncidentSignal["key"]) => read(rows).signals.find((s) => s.key === key)!;

describe("sustained trouble", () => {
  it.each([
    ["slow_answers", { replyMedianMs: 2400 }],
    ["missed_replies", { unheard: 2 }],
    ["voice_errors", { modelErrors: 1 }],
    ["late_words", { wordsP95Ms: 9000 }],
  ] as const)("finds %s and leaves the other signals steady", (key, numbers) => {
    const report = read(rowsOf("......xxxxx", numbers));
    expect(report.signals.filter((s) => s.state === "sustained").map((s) => s.key)).toEqual([key]);
    expect(report.signals.filter((s) => s.state === "steady")).toHaveLength(3);
    expect(incidentExit(report)).toBe(1);
  });

  it("names the release the trouble came with, and when it began", () => {
    const rows = rowsOf("......xxxx", { unheard: 1 }, (i) => ({ "sentry.release": i < 6 ? OLD : NEW }));
    expect(signal(rows, "missed_replies")).toMatchObject({ since: rows[6].timestamp, lastOver: rows[9].timestamp, releases: { [OLD]: { calls: 6, over: 0 }, [NEW]: { calls: 4, over: 4 } } });
    expect(incidentText(read(rows))).toContain(`release ${NEW}: 4 of 4`);
  });

  it("counts a call where Maya heard no words at all", () => {
    expect(signal(rowsOf(".....xxx", { childTurns: 0, unheard: 3 }), "missed_replies").state).toBe("sustained");
  });

  it("reads rows in time order, whatever order the file has", () => {
    expect(signal(rowsOf("xxxxx.....", { unheard: 1 }).reverse(), "missed_replies").state).toBe("recovered");
  });
});

describe("healthy and recovering calls", () => {
  it.each(["..........", "x.........", "...x....x...", ".........x", "...xx....."])("does not call %s sustained", (pattern) => {
    const report = read(rowsOf(pattern, { replyMedianMs: 5000, unheard: 1, modelErrors: 1, wordsP95Ms: 9000 }));
    expect(report.signals.map((s) => s.state)).toEqual(["steady", "steady", "steady", "steady"]);
    expect(incidentExit(report)).toBe(0);
  });

  it("shows which releases the healthy calls came from", () => {
    const rows = rowsOf("...........", {}, (i) => ({ "sentry.release": i < 6 ? OLD : NEW, wordsP95Ms: undefined }));
    const lines = incidentText(read(rows)).split("\n");
    expect(lines.filter((line) => line === `  release ${OLD}: 0 of 6`)).toHaveLength(3);
    expect(lines.filter((line) => line === `  release ${NEW}: 0 of 5`)).toHaveLength(3);
  });

  it("does not call a number at its goal slow", () => {
    expect(signal(rowsOf("xxxxxx", { replyMedianMs: 800 }), "slow_answers").state).toBe("steady");
  });

  it("needs four good calls out of five before it says recovered", () => {
    expect(signal(rowsOf("xxxxx...", { unheard: 1 }), "missed_replies").state).toBe("sustained");
    const report = read(rowsOf("xxxxx....", { unheard: 1 }));
    expect(report.signals.find((s) => s.key === "missed_replies")?.state).toBe("recovered");
    expect(incidentExit(report)).toBe(0);
  });
});

describe("not enough evidence", () => {
  it.each([[[]], [rowsOf("xxxx", { unheard: 1 })]])("never says healthy", (rows) => {
    const report = read(rows);
    expect(report.signals.every((s) => s.state === "not_enough")).toBe(true);
    expect(incidentExit(report)).toBe(2);
    expect(incidentText(report)).toContain("NOT ENOUGH CALLS");
  });

  it("does not count silent calls, missing numbers, repeated rows, other events, preview or old calls", () => {
    const four = rowsOf("xxxx", { unheard: 1 });
    const extra = [row(10, { childTurns: 0 }), row(11, { unheard: undefined }), four[3], row(12, { unheard: 1 }, { product_event: "maya.ended" }),
      row(13, { unheard: 1 }, { "sentry.environment": "preview" }), row(-100, { unheard: 1 }), row(61, { unheard: 1 }), row(14, { unheard: 1 }, { timestamp: "yesterday" }), null, "text"];
    expect(signal([...four, ...extra], "missed_replies")).toMatchObject({ state: "not_enough", calls: 4 });
  });
});

describe("one count for each call", () => {
  it.each([["missing", undefined], ["empty", ""], ["not text", 7], ["not a call ID", "PRIVATE call"]])("skips repeated rows when the call ID is %s", (_, callId) => {
    const bad = read(Array.from({ length: 5 }, () => row(5, { unheard: 1 }, { callId })));
    expect(bad).toMatchObject({ calls: 0, skipped: 5, lastCall: null });
    expect(bad.signals.every((s) => s.state === "not_enough")).toBe(true);
    expect(incidentText(bad) + JSON.stringify(bad)).not.toContain("PRIVATE");
    const trouble = rowsOf("xxxxx", { unheard: 1 });
    expect(signal([...trouble, ...Array.from({ length: 5 }, () => row(9, {}, { callId }))], "missed_replies")).toMatchObject({ state: "sustained", calls: 5 });
  });

  it("keeps the latest row of a call, whatever order the file has", () => {
    const { callId } = row(4);
    const rows = [...rowsOf("..xx", { unheard: 1 }), row(4, { unheard: 1 }), row(9, {}, { callId: callId.toUpperCase() })];
    for (const order of [rows, rows.toReversed()]) {
      expect(read(order)).toMatchObject({ calls: 5, skipped: 1, lastCall: rows[5].timestamp });
      expect(signal(order, "missed_replies")).toMatchObject({ state: "steady", calls: 5, over: 2 });
    }
  });

  it("gives the same answer in any order when two rows of a call have the same time", () => {
    const rows = [...rowsOf("..xx", { unheard: 1 }), row(4), row(4, { unheard: 1 })];
    expect(read(rows.toReversed())).toEqual(read(rows));
  });
});

it("prints no speech, name, call id or free text from the rows", () => {
  const rows = rowsOf("xxxxx", { unheard: 1 }, () => ({ "sentry.release": "PRIVATE Mia", text: "PRIVATE", child: "PRIVATE", email: "private@example.test", message: "PRIVATE", replyMedianMs: "PRIVATE" }));
  const report = read(rows);
  const shown = incidentText(report) + JSON.stringify(report);
  expect(shown).not.toMatch(/private|mia|00000000-/i);
  expect(shown).toContain("release unknown: 5 of 5");
});

it("does not credit a call closed by the website to a voice release", () => {
  expect(signal(rowsOf("xxxxx", { unheard: 1 }, () => ({ component: undefined })), "missed_replies").releases).toEqual({ unknown: { calls: 5, over: 5 } });
});

it("reads a list or a data list, and refuses anything else without repeating it", () => {
  expect(incidentRows("[1]")).toEqual([1]);
  expect(incidentRows('{"data":[2]}')).toEqual([2]);
  for (const text of ["PRIVATE words", "null", "{}", '{"data":"PRIVATE"}']) expect(incidentRows(text)).toBeNull();
});
