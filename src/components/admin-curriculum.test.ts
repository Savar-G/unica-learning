import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { boardView, buildCurriculumView, type CurriculumFounder, type CurriculumRows, type CurriculumStage } from "@/lib/admin-curriculum";
import { CURRICULUM_LEVELS, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { CurriculumBoard } from "./admin-curriculum";
import { CurriculumHeadActions, CurriculumSaveContext, CurriculumSaveProvider, createSaveGate, type CurriculumSave } from "./admin-curriculum-controls";
import { TopicDetail } from "./admin-curriculum-detail";

// Workbooks > Curriculum (UNI-284), rendered on the server as the first paint: Variant A's sections, the founder rules
// for each control, and the open topic's detail (rendered on the server, from ?topic=) with its method sentences and
// all 20 ladder sides.

const L3 = curriculumLevel("3")!;
const AT = "2026-11-29T20:00:00.000Z";
const ROWS: CurriculumRows = {
  methods: [{ topic_number: 6, status: "drafted", record: { summary: [
    { kind: "procedure", text: "Multiply `43 × 2` in columns as on [6a], then <b>carry</b>.", cites: ["kumon:C:6a"] },
    { kind: "introduces", text: "Starts with tens.", cites: [] },
    { kind: "progression", text: "Then hundreds.", cites: [], guess: true },
  ] } }],
  signoffs: [{ level: "3", scope: "topic", topic_number: 1, founder: "cedric", approved: true, updated_at: AT, updated_by_email: "cedric@example.invalid" }],
  sheets: [{ level: "3", sheet_code: "101a", status: "sent", updated_at: AT, updated_by_email: "luis@example.invalid" }],
};
const view = buildCurriculumView(L3, ROWS);
const cards = boardView(view);
const IDLE: CurriculumSave = { save: () => {}, busy: null, waiting: false, error: null };
/** Renders inside the page's save controller, idle unless `state` says a save is in flight. */
const render = (el: ReactElement, state: CurriculumSave = IDLE) => renderToStaticMarkup(createElement(CurriculumSaveContext, { value: state }, el));
/** The opening tags of the links whose tag has every one of `parts`, in any attribute order. */
const links = (html: string, ...parts: string[]) => (html.match(/<a [^>]*>/g) ?? []).filter((t) => parts.every((p) => t.includes(p)));
const detailOf = (n: number, you: CurriculumFounder | null) => createElement(TopicDetail, { topic: view.topics.find((t) => t.number === n)!, level: "3", you });
const board = (you: CurriculumFounder | null, state?: CurriculumSave, open: { stage?: CurriculumStage; topic?: number } = {}) =>
  render(createElement(CurriculumBoard, { view: cards, you, stage: open.stage, openTopic: open.topic ?? null, detail: open.topic ? detailOf(open.topic, you) : null }), state);
const head = (props: { you: CurriculumFounder | null; signedByYou: number }, state?: CurriculumSave) =>
  render(createElement(CurriculumHeadActions, { levels: CURRICULUM_LEVELS, level: "3", topics: 20, expectedUpdatedAt: null, ...props }), state);

describe("the Curriculum board", () => {
  it("shows the stage tracker, Needs you and the topics, compact at first", () => {
    const html = board("savar");
    for (const text of ["Level 3 by stage", "Missing openers", "Methods to fill", "Savar signed", "Cedric signed", "Ready for bank", "Needs you",
      "8 opening sheets missing", "Topics 3-11 and 3-13 to 3-20", "Copy photo list", "Level 3 sign-off and review skip", "Topics in Level 3", "Showing 6 of 20", "Show all 20 topics"])
      expect(html).toContain(text);
    expect(html.match(/class="adm-cu-topic[ "]/g)).toHaveLength(6);
    // The nine opener toggles: 101a sent, the rest needed.
    expect(html.match(/aria-label="Sheet [0-9]+a, topic/g)).toHaveLength(9);
    expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Sheet 101a, topic 3-11: sent/);
  });

  it("makes only the signed-in founder's own marks buttons; the other founder's are a status", () => {
    const html = board("savar");
    expect(html).toMatch(/<button[^>]*aria-label="Savar: not approved\. Approve topic 3-1"/);
    expect(html).not.toMatch(/<button[^>]*aria-label="Cedric:/);
    expect(html).toMatch(/<span class="adm-cu-disc is-static is-checked" title="Cedric approved topic 3-1 on Nov 29\. Only Cedric can change this\."/);
    const cedric = board("cedric");
    expect(cedric).toMatch(/<button[^>]*aria-label="Cedric: approved\. Remove your approval of topic 3-1"/);
    expect(cedric).not.toMatch(/<button[^>]*aria-label="Savar:/);
  });

  it("gives a team member who is not a founder no sign-off button, but still the sheet toggles", () => {
    const html = board(null);
    expect(html).not.toMatch(/aria-label="(Savar|Cedric)[^"]*: (not )?approved/);
    expect(html).toMatch(/<button[^>]*aria-label="Sheet 121a, topic 3-13: still needed\. Mark it as sent"/);
  });
});

describe("the head", () => {
  it("shows the level tabs with only Level 3 ready, who is signed in, and Approve all for a founder", () => {
    const html = head({ you: "cedric", signedByYou: 1 });
    expect(html.match(/<button[^>]*disabled=""[^>]*title="Level [124] is coming soon/g)).toHaveLength(3);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Level 3</);
    expect(html).toContain("Signed in as <b>Cedric</b>");
    // The first press only asks; Confirm is not there yet.
    expect(html).toContain(">Approve all as Cedric</button>");
    expect(html).not.toContain("Confirm");
    expect(head({ you: null, signedByYou: 0 })).not.toContain("Approve all");
    // Nothing left to sign: a status, no button.
    const done = head({ you: "savar", signedByYou: 20 });
    expect(done).toContain("All 20 approved as Savar");
    expect(done).not.toMatch(/<button[^>]*>[^<]*(Approve all|Confirm)/);
  });
});

describe("one save at a time in a tab", () => {
  it("disables Approve all and every sign-off and sheet control while any save is in flight", () => {
    const busy: CurriculumSave = { ...IDLE, busy: "topic:3", waiting: true };
    expect(head({ you: "savar", signedByYou: 1 }, busy)).toMatch(/<button[^>]*disabled=""[^>]*>Approve all as Savar</);
    const html = board("savar", busy);
    const own = html.match(/<button[^>]*aria-label="(Savar[^"]*: not approved[^"]*|Sheet [^"]*)"[^>]*>/g) ?? [];
    // 6 topic marks, 2 founder-card marks and 9 sheets.
    expect(own).toHaveLength(17);
    for (const b of own) expect(b).toContain('disabled=""');
    expect(board("savar").match(/<button[^>]*aria-label="Savar[^"]*: not approved[^"]*"[^>]*disabled=""/g)).toBeNull();
    // The stage filters only show topics: they stay usable during a save.
    expect(links(html, 'href="/admin/curriculum?stage=savar"', 'aria-label="Savar signed: 0 topics')).toHaveLength(1);
  });

  it("shows a refused save's words once, as an alert", () => {
    const html = board("savar", { ...IDLE, error: "Approvals changed in another tab. Refresh the page and try again." });
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain("Approvals changed in another tab. Refresh the page and try again.");
  });

  it("the gate refuses a second save until the first ends", () => {
    const gate = createSaveGate();
    expect(gate.take("all")).toBe(true);
    expect(gate.take("topic:1")).toBe(false);
    expect(gate.held).toBe("all");
    gate.release();
    expect(gate.take("topic:1")).toBe(true);
  });

  it("a control outside the controller is a mistake that shows at once", () => {
    expect(() => renderToStaticMarkup(createElement(CurriculumBoard, { view: cards, you: "savar" }))).toThrow(/CurriculumSaveProvider/);
    expect(renderToStaticMarkup(createElement(CurriculumSaveProvider, null, createElement(CurriculumBoard, { view: cards, you: "savar" })))).toContain("Needs you");
  });
});

describe("the open topic in the address", () => {
  it("shows no detail until a topic is open, and each card's Inspect link opens it, keeping the stage", () => {
    const html = board("savar");
    expect(html).not.toContain("in detail");
    expect(links(html, 'href="/admin/curriculum?topic=6"', 'aria-expanded="false"')).toHaveLength(1);
    expect(html).toContain(">Inspect</a>");
    const methods = board("savar", IDLE, { stage: "methods" });
    expect(links(methods, 'href="/admin/curriculum?stage=methods&amp;topic=7"')).toHaveLength(1);
    // With no topic open, the stage links are the plain addresses.
    expect(links(html, 'href="/admin/curriculum?stage=methods"', 'aria-label="Methods to fill')).toHaveLength(1);
  });

  it("keeps the open topic when the stage changes, in the stage links and in Show all", () => {
    const html = board("savar", IDLE, { stage: "methods", topic: 6 });
    // Methods is on: pressing it again shows all stages, topic 6 still open.
    expect(links(html, 'href="/admin/curriculum?topic=6"', 'aria-current="true"', 'aria-label="Methods to fill')).toHaveLength(1);
    expect(links(html, 'href="/admin/curriculum?stage=openers&amp;topic=6"', 'aria-label="Missing openers')).toHaveLength(1);
    expect(links(html, 'href="/admin/curriculum?stage=ready&amp;topic=6"', 'aria-label="Ready for bank')).toHaveLength(1);
    expect(html).toMatch(/<a class="adm-cu-clear"[^>]*href="\/admin\/curriculum\?topic=6"[^>]*>Show all<\/a>/);
    // The open card's Close keeps the stage and drops only the topic.
    expect(links(html, 'href="/admin/curriculum?stage=methods"', 'aria-expanded="true"')).toHaveLength(1);
    expect(board("savar", IDLE, { stage: "ready", topic: 6 })).toMatch(/<a class="adm-cu-link"[^>]*href="\/admin\/curriculum\?topic=6"[^>]*>Show all<\/a>/);
  });

  it("renders the open topic's detail right under its card, and Close takes the topic out of the address", () => {
    const html = board("savar", IDLE, { topic: 6 });
    expect(html.match(/in detail"/g)).toHaveLength(1);
    const card = html.indexOf('aria-label="Topic 3-6: ');
    const detail = html.indexOf('aria-label="Topic 3-6 in detail"');
    expect(card).toBeGreaterThan(-1);
    expect(detail).toBeGreaterThan(card);
    expect(links(html, 'href="/admin/curriculum"', 'aria-expanded="true"', 'aria-controls="cu-topic-6"')).toHaveLength(1);
    expect(html).toContain(">Close</a>");
    // The detail's own founder mark saves through the same controller.
    expect(html.slice(detail)).toMatch(/<button[^>]*aria-label="Savar: not approved\. Approve topic 3-6"/);
  });

  it("an open topic past the first six shows every card, with the detail between its card and the next", () => {
    const html = board("cedric", IDLE, { topic: 15 });
    expect(html.match(/class="adm-cu-topic[ "]/g)).toHaveLength(20);
    expect(html).not.toContain("Show all 20 topics");
    const detail = html.indexOf('aria-label="Topic 3-15 in detail"');
    expect(html.indexOf('aria-label="Topic 3-15: ')).toBeLessThan(detail);
    expect(html.indexOf('aria-label="Topic 3-16: ')).toBeGreaterThan(detail);
  });

  it("shows the detail after the cards when the stage hides the open card", () => {
    const html = board("savar", IDLE, { stage: "ready", topic: 6 });
    expect(html).toContain("No topics at this stage right now.");
    expect(html).toContain('aria-label="Topic 3-6 in detail"');
  });
});

describe("a topic's detail", () => {
  it("shows the method with math in code and page tokens, escapes the text, and lists every ladder side behind Show all", () => {
    const html = render(detailOf(6, "savar"));
    expect(html).toContain("How we teach this topic (draft)");
    // Only the guess carries the amber badge.
    expect(html.match(/Unverified guess · needs photo/g)).toHaveLength(1);
    expect(html).toMatch(/<span class="adm-chip is-muted">progression<\/span><span class="adm-chip is-warn"[^>]*>Unverified guess · needs photo</);
    expect(html).toContain('<code class="adm-cu-math">43 × 2</code>');
    expect(html).toContain('<span class="adm-cu-page">6a</span>');
    expect(html).toContain("&lt;b&gt;carry&lt;/b&gt;");
    expect(html).toContain("Sheet-by-sheet ladder (20 sides · 1a to 10b)");
    expect(html.match(/<tr><td class="adm-mono adm-num">/g)).toHaveLength(8);
    expect(html).toContain("Show all 20 sides");
    expect(html).toContain("Missing worked methods (3)");
  });

  it("warns of a missing opener with a Mark sent toggle, and says when no method is stored", () => {
    const html = render(detailOf(13, null));
    expect(html).toContain("Opening sheet 121a is missing.");
    expect(html).toMatch(/<button[^>]*aria-label="Sheet 121a, topic 3-13: still needed/);
    expect(html).toContain("No method record is stored for this topic yet.");
    expect(html).not.toContain("Opening sheet 101a");
  });
});
