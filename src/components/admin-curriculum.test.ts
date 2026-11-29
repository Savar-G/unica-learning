import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { buildCurriculumView, type CurriculumFounder, type CurriculumRows } from "@/lib/admin-curriculum";
import { CURRICULUM_LEVELS, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { CurriculumBoard } from "./admin-curriculum";
import { CurriculumHeadActions } from "./admin-curriculum-controls";
import { TopicDetail } from "./admin-curriculum-topic";

// Workbooks > Curriculum (UNI-284), rendered on the server as the first paint: Variant A's sections, the founder rules
// for each control, and a topic's detail with its method sentences and all 20 ladder sides.

const L3 = curriculumLevel("3")!;
const AT = "2026-11-29T20:00:00.000Z";
const ROWS: CurriculumRows = {
  methods: [{ topic_number: 6, status: "drafted", record: { summary: [
    { kind: "procedure", text: "Multiply `43 × 2` in columns as on [6a], then <b>carry</b>.", cites: ["kumon:C:6a"] },
    { kind: "introduces", text: "Starts with tens.", cites: [] },
  ] } }],
  signoffs: [{ level: "3", scope: "topic", topic_number: 1, founder: "cedric", approved: true, updated_at: AT, updated_by_email: "cedric@example.invalid" }],
  sheets: [{ level: "3", sheet_code: "101a", status: "sent", updated_at: AT, updated_by_email: "luis@example.invalid" }],
};
const view = buildCurriculumView(L3, ROWS);
const board = (you: CurriculumFounder | null) => renderToStaticMarkup(createElement(CurriculumBoard, { view, you }));
const noop = { level: "3", waiting: false, save: () => {} };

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
    const html = renderToStaticMarkup(createElement(CurriculumHeadActions, { levels: CURRICULUM_LEVELS, level: "3", you: "cedric", signedByYou: 1, topics: 20 }));
    expect(html.match(/<button[^>]*disabled=""[^>]*title="Level [124] is coming soon/g)).toHaveLength(3);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Level 3</);
    expect(html).toContain("Signed in as <b>Cedric</b>");
    expect(html).toContain(">Approve all as Cedric</button>");
    const luis = renderToStaticMarkup(createElement(CurriculumHeadActions, { levels: CURRICULUM_LEVELS, level: "3", you: null, signedByYou: 0, topics: 20 }));
    expect(luis).not.toContain("Approve all");
    const done = renderToStaticMarkup(createElement(CurriculumHeadActions, { levels: CURRICULUM_LEVELS, level: "3", you: "savar", signedByYou: 20, topics: 20 }));
    expect(done).toMatch(/<button[^>]*disabled=""[^>]*>All 20 approved as Savar</);
  });
});

describe("a topic's detail", () => {
  it("shows the method with math in code and page tokens, escapes the text, and lists every ladder side behind Show all", () => {
    const topic = view.topics.find((t) => t.number === 6)!;
    const html = renderToStaticMarkup(createElement(TopicDetail, { topic, c: { ...noop, you: "savar" } }));
    expect(html).toContain("How we teach this topic (draft)");
    expect(html).toContain('<code class="adm-cu-math">43 × 2</code>');
    expect(html).toContain('<span class="adm-cu-page">6a</span>');
    expect(html).toContain("&lt;b&gt;carry&lt;/b&gt;");
    expect(html).toContain("Sheet-by-sheet ladder (20 sides · 1a to 10b)");
    expect(html.match(/<tr><td class="adm-mono adm-num">/g)).toHaveLength(8);
    expect(html).toContain("Show all 20 sides");
    expect(html).toContain("Missing worked methods (3)");
  });

  it("warns of a missing opener with a Mark sent toggle, and says when no method is stored", () => {
    const topic = view.topics.find((t) => t.number === 13)!;
    const html = renderToStaticMarkup(createElement(TopicDetail, { topic, c: { ...noop, you: null } }));
    expect(html).toContain("Opening sheet 121a is missing.");
    expect(html).toMatch(/<button[^>]*aria-label="Sheet 121a, topic 3-13: still needed/);
    expect(html).toContain("No method record is stored for this topic yet.");
    expect(html).not.toContain("Opening sheet 101a");
  });
});
