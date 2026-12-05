import type { Ladder, MissingPage, MissingReport, ShapeMap, TopicMap } from "./types";

// The Markdown pages of the private files, for the founders. Every value comes from the checked JSON.
const cell = (value: unknown): string => String(value).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const row = (cells: unknown[]): string => `| ${cells.map(cell).join(" | ")} |`;
const table = (head: string[], rows: unknown[][]): string[] => [row(head), row(head.map(() => "---")), ...rows.map(row)];
const short = (ref: string): string => ref.split(":").at(-1) ?? ref;
const title = (kind: string, map: { source: string; level: string; unicaLevel: string }): string =>
  `# Level ${map.unicaLevel} ${kind} (${map.source} ${map.level})`;

export function topicMapMarkdown(map: TopicMap): string {
  return [
    title("topic map", map),
    "",
    ...table(
      ["Code", "Working title", "Unica pages", "Std time (min)", "Reference sheets", "Photographed", "No verified front photo", "No verified back photo", "Steps with no method", "Unknown steps"],
      map.topics.map((t) => [
        t.code,
        t.title,
        `${t.unicaPages[0]}-${t.unicaPages[1]}`,
        t.stdTimeMin === "not_stated" ? "not stated" : t.stdTimeMin.join("-"),
        `${t.referenceSheets.join("-")} (${t.referenceSheetsFrom === "contents" ? "contents" : "ten in order"})`,
        t.photographed.map(short).join(", ") || "none",
        t.unphotographedA,
        t.unphotographedB,
        t.gaps.noMethod,
        t.gaps.stepNotKnown,
      ]),
    ),
    "",
  ].join("\n");
}

export function ladderMarkdown(ladder: Ladder, map: TopicMap): string {
  const out = [title("ladders", ladder), ""];
  for (const topic of map.topics) {
    out.push(`## ${topic.code} ${topic.title}`, "");
    const lines = ladder.lines.filter((l) => l.topic === topic.topic).sort((a, b) => a.unicaPage - b.unicaPage);
    out.push(
      ...table(
        ["Page", "Sheet", "Role", "Kind", "Teaching step", "Cites", "Reason"],
        lines.map((l) => [
          l.unicaPage,
          `${l.sheet}${l.side}`,
          l.role,
          l.kind,
          l.reviewPosition ? `${l.step} (review at the top, no example)` : l.step,
          l.cites.map(short).join(", ") || "-",
          l.reason,
        ]),
      ),
      "",
    );
  }
  return out.join("\n");
}

function pageRows(pages: MissingPage[]): string[] {
  return table(["Topic", "Page", "State", "Needed to fill"], pages.map((p) => [p.code, short(p.ref), p.state.replace("_", " "), p.neededToFill]));
}

export function missingReportMarkdown(report: MissingReport): string {
  const { counts } = report;
  return [
    title("missing pages and methods", report),
    "",
    `Steps with no method: ${counts.noMethod}.${counts.filled === undefined ? "" : ` Steps filled by approved Unica worked examples: ${counts.filled}.`}${counts.skipped === undefined ? "" : ` Steps skipped by Cedric: ${counts.skipped}.`} Steps that code cannot tell: ${counts.stepNotKnown}. Missing openers: ${counts.openers}. Fronts with no verified photo: ${counts.aSides}. Backs with no verified photo: ${counts.bSides}.`,
    "",
    report.reviewTopics.length > 0
      ? `Topics ${report.reviewTopics.join(", ")} review an earlier level. ${report.filled === undefined
        ? "Their steps may be skipped as prior-level review if both founders confirm."
        : "Cedric can confirm skipping their worked-example requests."}`
      : "No topic is marked as a review of an earlier level.",
    "",
    "## Steps with no method",
    "",
    ...table(
      ["Topic", "Step", "Look at", "Pages", "Prior-level review", "Needed to fill"],
      report.steps.map((s) => [s.code, s.words, s.highlights.join(", ") || "-", s.pages.map(short).join(", "), s.priorLevelReview ? "may skip" : "no", s.neededToFill]),
    ),
    "",
    ...(report.filled === undefined ? [] : [
      "## Steps filled by approved Unica worked examples",
      "",
      ...table(["Topic", "Step", "Pages", "Worked example", "Approved on"], report.filled.map((s) => [s.code, s.words, s.pages.map(short).join(", "), s.example, s.approvedOn])),
      "",
    ]),
    ...(report.skipped === undefined ? [] : [
      "## Steps skipped by Cedric",
      "",
      ...table(["Topic", "Step", "Pages", "Confirmed on"], report.skipped.map((s) => [s.code, s.words, s.pages.map(short).join(", "), s.confirmedOn])),
      "",
    ]),
    "## Missing openers (sheet 1, front)",
    "",
    ...pageRows(report.openers),
    "",
    "## Fronts with no verified photo",
    "",
    ...pageRows(report.aSides),
    "",
    "## Backs with no verified photo",
    "",
    ...pageRows(report.bSides),
    "",
  ].join("\n");
}

export function shapeMapMarkdown(map: ShapeMap): string {
  const forms = (statuses: string[]) => map.forms.filter((f) => statuses.includes(f.status));
  const formRows = (list: ShapeMap["forms"], withShape: boolean) =>
    table(
      withShape ? ["Form", "Shape", "Items", "Pages", "Why"] : ["Form", "Status", "Items", "Pages", "Why"],
      list.map((f) => [f.form, withShape ? f.shape : f.status.replace("_", " "), f.items, f.pages.map(short).join(", "), f.reason]),
    );
  return [
    title("question forms against the B2 shapes", map),
    "",
    `${map.totalItems} items: ${map.mappedItems} print with a B2 shape today, ${map.missingItems} need a new shape, a wider one, or a layout/method change.`,
    "",
    "## Supported by B2 shapes today",
    "",
    ...formRows(forms(["mapped"]), true),
    "",
    "## Missing shapes and capability gaps for the build track",
    "",
    ...formRows(forms(["missing_shape", "capability_gap"]), false),
    "",
    "## Page features that no B2 face prints",
    "",
    ...table(["Feature", "Kind", "Pages", "Why"], map.pageFeatures.map((p) => [p.kind, p.what.replace("_", " "), p.pages.map(short).join(", "), p.reason])),
    "",
  ].join("\n");
}
