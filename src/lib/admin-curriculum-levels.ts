import "server-only";
// The levels the Curriculum page reviews (UNI-284). Level 3's prepared files (docs/workbook-v2-levels/level-3, made by
// npm run reference:prep) are imported here, so the build bundles them with the server code: no file is read at run
// time. Only Unica's own words come out: sheet codes lose their source prefix. Server only: the files are large.
import ladders from "../../docs/workbook-v2-levels/level-3/ladders.json";
import missingReport from "../../docs/workbook-v2-levels/level-3/missing-pages.json";
import shapes from "../../docs/workbook-v2-levels/level-3/shape-map.json";
import topicMap from "../../docs/workbook-v2-levels/level-3/topic-map.json";
import { sheetCode, type CurriculumLevelData, type LadderKind, type LadderRole, type ShapeGap } from "@/lib/admin-curriculum";
import type { MissingStep } from "@/lib/reference-level-prep/types";
import type { LadderLine } from "@/lib/admin-bank";

type ReportStep = Pick<MissingStep, "topic" | "words" | "pages" | "priorLevelReview" | "neededToFill"> & { kind: string };
const missing: Omit<typeof missingReport, "steps" | "skipped"> & { steps: ReportStep[]; skipped?: ReportStep[] } = missingReport;

/** The level tabs: only a level with prepared files is ready. */
export const CURRICULUM_LEVELS = [
  { id: "1", label: "L1", ready: false },
  { id: "2", label: "L2", ready: false },
  { id: "3", label: "Level 3", ready: true },
  { id: "4", label: "L4", ready: false },
] as const;
export type CurriculumLevelTab = (typeof CURRICULUM_LEVELS)[number];

const sheetNumber = (ref: string) => Number.parseInt(sheetCode(ref), 10);

function levelThree(): CurriculumLevelData {
  const topics = topicMap.topics.map((t) => ({ number: t.topic, code: t.code, title: t.title, unicaPages: [t.unicaPages[0], t.unicaPages[1]] as const }));
  // A shape gap belongs to each topic that has one of its pages, with only that topic's pages.
  const byTopic = (pages: readonly string[]) => topicMap.topics.flatMap((t) => {
    const [from, to] = t.referenceSheets;
    const own = pages.filter((p) => sheetNumber(p) >= from && sheetNumber(p) <= to).map(sheetCode);
    return own.length ? [{ topic: t.topic, pages: own }] : [];
  });
  const shapeGaps: ShapeGap[] = [
    ...shapes.forms.filter((f) => f.status !== "mapped")
      .flatMap((f) => byTopic(f.pages).map((g) => ({ ...g, label: f.form, reason: f.reason, items: f.items }))),
    ...shapes.pageFeatures.flatMap((f) => byTopic(f.pages).map((g) => ({ ...g, label: `${f.kind.replaceAll("_", " ")} (${f.what})`, reason: f.reason, items: null }))),
  ];
  return {
    level: topicMap.unicaLevel,
    source: topicMap.source,
    sourceLevel: topicMap.level,
    unicaPages: [topics[0].unicaPages[0], topics[topics.length - 1].unicaPages[1]],
    topics,
    ladder: ladders.lines.map((l) => ({
      topic: l.topic, sheet: l.sheet, side: l.side === "b" ? "b" : "a", unicaPage: l.unicaPage,
      role: l.role as LadderRole, kind: l.kind as LadderKind, step: l.step,
    })),
    // Keep the skipped steps available if Cedric withdraws his confirmation.
    steps: [...missing.steps, ...(missing.skipped ?? [])].map((s) => ({
      topic: s.topic, words: s.words, pages: s.pages.map(sheetCode),
      priorLevelReview: s.priorLevelReview && s.kind === "no_method", neededToFill: s.neededToFill,
    })),
    openers: missing.openers.map((o) => ({ topic: o.topic, sheet: sheetCode(o.ref) })),
    shapeGaps,
    reviewTopics: missing.reviewTopics,
  };
}

const LEVELS: Record<string, CurriculumLevelData> = { "3": levelThree() };

/** The prepared files of a ready level, or null. */
export function curriculumLevel(level: string): CurriculumLevelData | null {
  return Object.hasOwn(LEVELS, level) ? LEVELS[level] : null;
}

export const DEFAULT_CURRICULUM_LEVEL = "3";

/**
 * The prepared ladder of a level with the sheets each line cites (as sheet codes, "1a"), for the admin bank's topic page
 * (UNI-267); null when the level has no prepared files.
 */
export function ladderLines(level: string): LadderLine[] | null {
  const data = curriculumLevel(level);
  if (!data) return null;
  const cites = new Map(ladders.lines.map((l) => [`${l.topic}/${l.sheet}${l.side === "b" ? "b" : "a"}`, l.cites.map(sheetCode)]));
  return data.ladder.map((l) => ({ ...l, cites: cites.get(`${l.topic}/${l.sheet}${l.side}`) ?? [] }));
}
