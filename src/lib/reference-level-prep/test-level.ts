// An invented level for the tests of this folder: source "demo", level "Z", Unica level 9. No real page is in here.
import { buildEvidence } from "@/lib/reference-method/evidence";
import { add, makeContents, makeExample, makeItem, makePage, statusesOf } from "@/lib/reference-method/test-records";
import type { TopicMethodRecord } from "@/lib/reference-method/types";
import type { ContentsRecord, PageRecord, ReferenceRecord, TranscriptStatus } from "@/lib/reference-record";
import { referenceRefOf, unicaPageOf } from "./ladder";
import { SHEETS_PER_TOPIC, SIDES, TOPICS_PER_LEVEL, type Ladder, type LadderLine, type LevelKey, type TopicMap } from "./types";

export const DEMO: LevelKey = { source: "demo", level: "Z", unicaLevel: "9" };
const LETTERS = "ABCDEFGHIJKLMNOPQRST";
export const titleOf = (topic: number): string => `Pebble Game ${LETTERS[topic - 1]}`;
export const firstSheet = (topic: number): number => (topic - 1) * SHEETS_PER_TOPIC + 1;

export interface DemoLevel {
  records: ReferenceRecord[];
  statusByRef: Map<string, TranscriptStatus>;
}

// Every topic has a page on its fifth sheet. Topics other than `withoutOpener` also have their opener, which shows a
// worked example of its step.
export function demoLevel(opts: { withoutOpener?: number[]; statuses?: Record<string, TranscriptStatus>; extra?: PageRecord[]; contents?: ContentsRecord } = {}): DemoLevel {
  const pages: PageRecord[] = [];
  for (let topic = 1; topic <= TOPICS_PER_LEVEL; topic += 1) {
    const title = titleOf(topic);
    if (!(opts.withoutOpener ?? []).includes(topic)) {
      pages.push(makePage(`${firstSheet(topic)}a`, { title, examples: [makeExample(add(20 + topic, 3))], items: [makeItem(1, add(30 + topic, 4))] }));
    }
    pages.push(makePage(`${firstSheet(topic) + 4}a`, { title, items: [makeItem(1, add(40 + topic, 5)), makeItem(2, add(49, 3 + (topic % 5)))] }));
  }
  pages.push(...(opts.extra ?? []));
  const contents =
    opts.contents ?? makeContents(Array.from({ length: TOPICS_PER_LEVEL }, (_, i) => ({ n: i + 1, title: titleOf(i + 1), sheets: null, std_time_min: [2, 4] })));
  const records: ReferenceRecord[] = [...pages, contents];
  return { records, statusByRef: statusesOf(records, opts.statuses) };
}

// Method records with the facts of code and a short summary that cites the first page with facts.
export function demoMethods(level: DemoLevel, topics?: number[]): TopicMethodRecord[] {
  return (topics ?? Array.from({ length: TOPICS_PER_LEVEL }, (_, i) => i + 1)).map((topic) => {
    const built = buildEvidence({ key: { source: DEMO.source, level: DEMO.level, topic }, ...level, includeMachineRead: false });
    if (!built.ok) throw new Error(built.problems.join("\n"));
    const first = built.evidence.pages.find((p) => p.facts === "used")?.ref;
    const summary = first ? [{ kind: "introduces" as const, text: `[${first.split(":")[2]}] adds a small number to a number with tens.`, cites: [first] }] : [];
    return { kind: "topic_method", source: DEMO.source, level: DEMO.level, topic, evidence: built.evidence, summary, summary_draft: null, status: "drafted", approvals: [] };
  });
}

// A ladder that keeps every rule: sheet 1a an example, sheets 9 and 10 word sheets, photographed fronts observed.
export function validLadder(map: TopicMap): Ladder {
  const lines: LadderLine[] = [];
  for (const entry of map.topics) {
    for (let sheet = 1; sheet <= SHEETS_PER_TOPIC; sheet += 1) {
      for (const side of SIDES) {
        const ref = referenceRefOf(map, entry, sheet, side);
        const photographed = entry.photographed.includes(ref);
        const word = sheet >= SHEETS_PER_TOPIC - 1;
        lines.push({
          topic: entry.topic,
          code: entry.code,
          sheet,
          side,
          unicaPage: unicaPageOf(entry.topic, sheet, side),
          role: word ? "word" : sheet === 1 && side === "a" ? "example" : "practice",
          step: `Invented step ${sheet}${side} of ${entry.code}.`,
          kind: photographed ? "observed" : "own",
          cites: photographed ? [ref] : [],
          sameTopicOnly: true,
          reason: `Invented reason ${sheet}${side}.`,
          ...(side === "b" && !photographed ? { hasExample: false as const, dropsScaffold: true as const, reviewPosition: "top_of_page" as const } : {}),
        });
      }
    }
  }
  return { kind: "level_ladder", ...DEMO, lines };
}
