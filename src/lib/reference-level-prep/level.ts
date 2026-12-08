import { loadLevelRecords } from "@/lib/reference-method/files";
import { contentsRefOf, makeMethodKey, methodRef } from "@/lib/reference-method/identity";
import { readMethodsFolder } from "@/lib/reference-method/import";
import type { TopicMethodRecord } from "@/lib/reference-method/types";
import { checkAgainstRecords } from "@/lib/reference-method/workflow";
import type { PageRecord } from "@/lib/reference-record";
import { TOPICS_PER_LEVEL, type LevelKey } from "./types";

export interface LevelInputs {
  key: LevelKey;
  // The method record of each topic, in the order of the topics, each checked against the page records of now.
  methods: TopicMethodRecord[];
  // The verified page records of the level: no machine_read record.
  pages: PageRecord[];
}

export type LevelRead = { ok: true; level: LevelInputs } | { ok: false; problems: string[] };

const UNICA_LEVEL_RE = /^[1-9]\d?$/;

export function makeLevelKey(source: unknown, level: unknown, unicaLevel: unknown): { ok: true; key: LevelKey } | { ok: false; error: string } {
  const made = makeMethodKey(source, level, 1);
  if (!made.ok) return made;
  if (typeof unicaLevel !== "string" || !UNICA_LEVEL_RE.test(unicaLevel)) {
    return { ok: false, error: "unica-level must be a whole number from 1 to 99, for example 3" };
  }
  return { ok: true, key: { source: made.key.source, level: made.key.level, unicaLevel } };
}

// The page records, the contents record and one method record for each topic of the contents chart. Each method record
// must still hold the facts that code computes from the page records: a stale record stops the reports.
export async function readLevel(key: LevelKey, recordsDir: string, methodsDir: string): Promise<LevelRead> {
  const loaded = await loadLevelRecords(recordsDir);
  if (!loaded.ok) return loaded;
  const { records, statusByRef } = loaded.level;
  const contentsRef = contentsRefOf(key);
  const contents = records.find((r) => r.source_ref === contentsRef);
  if (contents?.kind !== "contents") return { ok: false, problems: [`no contents record "${contentsRef}" in the records folder`] };
  const numbers = contents.topics.map((t) => t.n);
  const wanted = Array.from({ length: TOPICS_PER_LEVEL }, (_, i) => i + 1);
  if (numbers.join() !== wanted.join()) {
    return { ok: false, problems: [`${contentsRef} must list topics 1 to ${TOPICS_PER_LEVEL} in order, once each. It lists ${numbers.join(", ") || "none"}`] };
  }

  const read = await readMethodsFolder(methodsDir);
  const problems = [...read.problems];
  const ofLevel = read.records.filter((r) => r.source === key.source && r.level === key.level);
  const methods: TopicMethodRecord[] = [];
  for (const topic of wanted) {
    const record = ofLevel.find((r) => r.topic === topic);
    const ref = methodRef({ ...key, topic });
    if (!record) {
      problems.push(`${ref}: there is no method record. Run reference:method draft for this topic first`);
      continue;
    }
    const checked = checkAgainstRecords(record, loaded.level);
    if (!checked.ok) problems.push(...checked.problems.map((p) => `${ref}: ${p}`));
    else methods.push(record);
  }
  if (problems.length > 0) return { ok: false, problems };
  const pages = records.filter(
    (r): r is PageRecord => r.kind === "page" && r.source_ref.startsWith(`${key.source}:${key.level}:`) && statusByRef.get(r.source_ref) !== "machine_read",
  );
  return { ok: true, level: { key, methods, pages } };
}
