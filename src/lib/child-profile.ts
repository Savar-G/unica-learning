import { createHash } from "node:crypto";
import { effectiveMarkingEvents, effectiveSkillMarks, type EffectiveMark } from "@/lib/scan-marking";
import {
  BC_SKILL_MAP,
  REPORTED_STRAND,
  curriculumOrder,
  skillStateChanges,
  profileSkillResults,
  storedProfile,
  strandCertainty,
  strandStatus,
  worstFirst,
  type Certainty,
  type Grade,
  type LearnerProfile,
  type Level,
  type ProfileLearning,
  type RecordedSkillState,
  type ReportedStrand,
  type SkillMark,
  type StandardSkillState,
  type StrandStatus,
} from "@/lib/assessment";
import { withTimeLimit, type AiClient } from "@/lib/ai-client";
import { CHILD_PROFILE_AI_MS, readChildProfileAiFacts, writeChildProfileFindings, type FindingDrop, type QuestionReader } from "@/lib/child-profile-ai";
import { SpendRefused } from "@/lib/maya-spend-ai";
import { learningEvents, type EventSource, type LearningEvent, type LearningEventStore } from "@/lib/learning-events";
import type { Interest, LearningGoal, LearningStyle, MathFeeling, WeeklyTime } from "@/lib/learning-style";

export const CHILD_PROFILE_SCHEMA_VERSION = 2;

export interface StandardEvents {
  right: number;
  rightWithHelp: number;
  wrong: number;
  blank: number;
  hints: number;
  stuckSteps: string[];
  mistakes: string[];
  sources: Record<EventSource, number>;
  lastAt: string | null;
}

export interface ChildStandard {
  code: string;
  text: string;
  grade: Level;
  strand: ReportedStrand;
  aboveGrade: boolean;
  correct: number;
  total: number;
  status: StrandStatus;
  certainty: Certainty;
  assessment: { correct: number; total: number; status: StrandStatus } | null;
  events: StandardEvents;
  evidence: { assessmentId: string | null; events: string[] };
}

export interface ChildProfileFinding {
  standard: string;
  hypothesis: string;
  events: string[];
}

export interface ChildLearnerProfile {
  schemaVersion: typeof CHILD_PROFILE_SCHEMA_VERSION;
  grade: Grade;
  assessment: { assessmentId: string; completedAt: string | null; buildId: string | null; profile: LearnerProfile } | null;
  standards: ChildStandard[];
  secure: string[];
  notYetSecure: string[];
  preferences: { styles: LearningStyle[]; interests: Interest[] };
  parent: { feeling: MathFeeling | null; goal: LearningGoal | null; weeklyTime: WeeklyTime | null };
  events: { counted: number; inAssessmentProfile: number; lastAt: string | null };
  ai: { model: string; findings: ChildProfileFinding[]; askedOf?: string } | null;
}

export interface BaseAssessment {
  assessmentId: string;
  completedAt: string | null;
  buildId: string | null;
  profile: unknown;
}

export interface ChildProfileInput {
  grade: Grade;
  learning: ProfileLearning | null;
  assessment: BaseAssessment | null;
  events: readonly LearningEvent[];
}

const STANDARDS = new Map(BC_SKILL_MAP.standards.map((s) => [s.code, s]));

const newest = (times: readonly string[]) => times.reduce<string | null>((last, t) => (last === null || t > last ? t : last), null);

export function childProfileFacts(input: ChildProfileInput): ChildLearnerProfile | null {
  const facts = buildFacts(input);
  return facts.assessment || facts.events.counted > 0 ? facts : null;
}

function buildFacts(input: ChildProfileInput): ChildLearnerProfile {
  const base = input.assessment ? storedProfile(input.assessment.profile) : null;
  const baseId = base ? input.assessment!.assessmentId : null;
  const inProfile = (e: LearningEvent) => e.source === "assessment" && e.question.source === "assessment" && e.question.assessmentId === baseId;
  const counted = input.events.filter((e) => !inProfile(e));

  const fromTest = new Map((base?.standards ?? []).map((s) => [s.code, s]));
  const codes = [...new Set([...fromTest.keys(), ...counted.map((e) => e.skill.standard)])].filter((code) => STANDARDS.has(code));
  const standards = codes.map((code): ChildStandard => {
    const mine = counted.filter((e) => e.skill.standard === code);
    const known = STANDARDS.get(code)!;
    const tested = fromTest.get(code);
    const count = (result: LearningEvent["result"]) => mine.filter((e) => e.result === result).length;
    const source = (s: EventSource) => mine.filter((e) => e.source === s).length;
    const events: StandardEvents = {
      right: count("right"),
      rightWithHelp: count("right_with_help"),
      wrong: count("wrong"),
      blank: count("blank"),
      hints: mine.reduce((n, e) => n + e.hints, 0),
      stuckSteps: [...new Set(mine.flatMap((e) => e.stuckStep ?? []))],
      mistakes: [...new Set(mine.flatMap((e) => e.mistake ?? []))],
      sources: { call: source("call"), marking: source("marking"), assessment: source("assessment") },
      lastAt: newest(mine.map((e) => e.occurredAt)),
    };
    const correct = (tested?.correct ?? 0) + events.right;
    const total = (tested?.total ?? 0) + mine.length;
    return {
      code,
      text: known.text,
      grade: known.grade,
      strand: REPORTED_STRAND[known.strand],
      aboveGrade: known.grade > input.grade,
      correct,
      total,
      status: strandStatus(correct, total),
      certainty: strandCertainty(correct, total),
      assessment: tested ? { correct: tested.correct, total: tested.total, status: tested.status } : null,
      events,
      evidence: { assessmentId: tested ? baseId : null, events: mine.map((e) => e.id) },
    };
  }).sort(curriculumOrder);

  const { learning } = input;
  return {
    schemaVersion: CHILD_PROFILE_SCHEMA_VERSION,
    grade: input.grade,
    assessment: base ? { assessmentId: baseId!, completedAt: input.assessment!.completedAt, buildId: input.assessment!.buildId, profile: base } : null,
    standards,
    secure: standards.filter((s) => s.status === "secure").map((s) => s.code),
    notYetSecure: standards
      .filter((s) => !s.aboveGrade && s.status !== "secure")
      .sort(worstFirst)
      .map((s) => s.code),
    preferences: { styles: [...(learning?.styles ?? [])], interests: [...(learning?.interests ?? [])] },
    parent: { feeling: learning?.feeling ?? null, goal: learning?.goal ?? null, weeklyTime: learning?.weeklyTime ?? null },
    events: { counted: counted.length, inAssessmentProfile: input.events.length - counted.length, lastAt: newest(counted.map((e) => e.occurredAt)) },
    ai: null,
  };
}

export interface StoredChildProfile {
  revision: number;
  buildToken: string;
  builtAt: string;
  schemaVersion: number;
  profile: unknown;
}

export interface ChildProfileSource {
  parentId: string;
  grade: Grade;
  learning: ProfileLearning | null;
  assessment: BaseAssessment | null;
}

export interface NewChildProfile {
  childId: string;
  parentId: string;
  assessmentId: string | null;
  profile: ChildLearnerProfile;
  skillChanges?: SkillChanges;
  markingRevision?: number;
  skillStatesPending?: boolean;
}

export interface SkillChanges {
  rows: readonly StandardSkillState[];
  tests: readonly string[];
}

export type ExpectedBuild = Pick<StoredChildProfile, "revision" | "buildToken"> | null;

export interface SkillInputs {
  tests: { assessmentId: string; completedAt: string; profile: unknown; unreliable: boolean }[];
  workbookStandards: string[];
  history: RecordedSkillState[];
}

export interface ChildProfileStore {
  marks?(childId: string): Promise<{ revision: number; items: EffectiveMark[] }>;
  current(childId: string): Promise<StoredChildProfile | null>;
  inputs(childId: string): Promise<ChildProfileSource | null>;
  save(profile: NewChildProfile, expected: ExpectedBuild, signal?: AbortSignal): Promise<{ revision: number; buildToken: string } | "changed" | { refused: string }>;
  skillInputs(childId: string): Promise<SkillInputs>;
}

export interface ChildProfileSeams {
  profiles: ChildProfileStore;
  events: LearningEventStore;
  ai?: AiClient | null;
  keepFindings?: boolean;
  questions?: QuestionReader | null;
  aiMs?: number;
}

export type FindingsOutcome =
  | { outcome: "off" | "no_events" | "kept" }
  | { outcome: "failed"; problem: string }
  | { outcome: "none" | "late"; dropped: FindingDrop[] }
  | { outcome: "stored"; kept: number; dropped: FindingDrop[] };

export type SkillStatesOutcome = { outcome: "recorded"; changes: number } | { outcome: "failed"; problem: string };

export type RebuildResult =
  | { built: true; revision: number; profile: ChildLearnerProfile; findings: FindingsOutcome; skillStates: SkillStatesOutcome }
  | { built: false; reason: "no_child" | "nothing_to_build" | "busy" }
  | { built: false; reason: "refused"; detail: string };

export const REBUILD_TRIES = 3;
const ALL_TIME = { from: "2000-01-01T00:00:00.000Z", to: "9999-01-01T00:00:00.000Z" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function storedChildProfile(value: unknown): ChildLearnerProfile | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const version = (value as { schemaVersion?: unknown }).schemaVersion;
  if (version === 1) return { ...(value as Omit<ChildLearnerProfile, "schemaVersion" | "ai">), schemaVersion: CHILD_PROFILE_SCHEMA_VERSION, ai: null };
  return version === CHILD_PROFILE_SCHEMA_VERSION ? (value as ChildLearnerProfile) : null;
}

export async function readChildProfile(store: ChildProfileStore, childId: string): Promise<{ revision: number; builtAt: string; profile: ChildLearnerProfile } | null> {
  if (!UUID.test(childId)) return null;
  const stored = await store.current(childId.toLowerCase());
  const profile = stored && storedChildProfile(stored.profile);
  return profile ? { revision: stored!.revision, builtAt: stored!.builtAt, profile } : null;
}

export async function rebuildChildProfile(childId: string, seams: ChildProfileSeams): Promise<RebuildResult> {
  const { profiles, events, ai = null } = seams;
  if (!UUID.test(childId)) return { built: false, reason: "no_child" };
  const id = childId.toLowerCase();
  for (let tries = 0; tries < REBUILD_TRIES; tries++) {
    const stored = await profiles.current(id);
    const expected: ExpectedBuild = stored && { revision: stored.revision, buildToken: stored.buildToken };
    const earlier = stored ? storedChildProfile(stored.profile)?.ai ?? null : null;
    const source = await profiles.inputs(id);
    if (!source) return { built: false, reason: "no_child" };
    const raw = await learningEvents(events).read(id, ALL_TIME);
    const marks = await profiles.marks?.(id);
    const read = marks ? effectiveMarkingEvents(raw, marks.items) : raw;
    const profile = buildFacts({ ...source, events: read });
    const planned = await plannedChanges(profiles, id, source.grade, marks ? effectiveSkillMarks(marks.items) : []);
    if (!profile.assessment && profile.events.counted === 0 && !expected && !marks?.items.length && !("changes" in planned && planned.changes.length > 0)) return { built: false, reason: "nothing_to_build" };
    const row = { childId: id, parentId: source.parentId, assessmentId: profile.assessment?.assessmentId ?? null, markingRevision: marks?.revision };
    const storing = seams.keepFindings ? { ...profile, ai: earlier } : profile;
    const { saved, states } = await saveFacts(profiles, { ...row, profile: storing }, expected, planned);
    if (saved === "changed") continue;
    if ("refused" in saved) return { built: false, reason: "refused", detail: saved.refused };
    const facts = { built: true as const, revision: saved.revision, profile: storing, skillStates: states };
    if (!ai) return { ...facts, findings: { outcome: "off" } };
    if (read.length === 0) return { ...facts, findings: { outcome: "no_events" } };
    const ownedAi = ai.withUsage?.({ parentId: source.parentId, childId: id, source: { kind: "child_profile", id } }) ?? ai;
    return { ...(await addFindings({ ...seams, ai: ownedAi }, { ...row, profile, skillStatesPending: states.outcome === "failed" }, saved, read, earlier)), skillStates: states };
  }
  return { built: false, reason: "busy" };
}

const problemOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type PlannedChanges = { changes: StandardSkillState[]; tests: string[] } | { problem: string };

async function plannedChanges(profiles: ChildProfileStore, childId: string, schoolGrade: Grade, marks: readonly SkillMark[]): Promise<PlannedChanges> {
  try {
    const { tests, workbookStandards, history } = await profiles.skillInputs(childId);
    const results = tests.flatMap((t) => profileSkillResults(t.profile, t.completedAt, t.unreliable));
    return { changes: skillStateChanges({ schoolGrade, tests: results, workbookStandards, marks }, history), tests: tests.map((t) => t.assessmentId) };
  } catch (e) {
    const problem = problemOf(e);
    console.error("[child profile] skill states not read", childId, problem);
    return { problem };
  }
}

async function saveFacts(profiles: ChildProfileStore, built: NewChildProfile, expected: ExpectedBuild, planned: PlannedChanges) {
  if ("problem" in planned) return { saved: await profiles.save({ ...built, skillStatesPending: true }, expected), states: { outcome: "failed", problem: planned.problem } satisfies SkillStatesOutcome };
  const changes = planned.changes.length;
  if (changes === 0) return { saved: await profiles.save(built, expected), states: { outcome: "recorded", changes } satisfies SkillStatesOutcome };
  try {
    return { saved: await profiles.save({ ...built, skillChanges: { rows: planned.changes, tests: planned.tests } }, expected), states: { outcome: "recorded", changes } satisfies SkillStatesOutcome };
  } catch (e) {
    const problem = problemOf(e);
    console.error("[child profile] skill states not recorded", built.childId, problem);
    return { saved: await profiles.save({ ...built, skillStatesPending: true }, expected), states: { outcome: "failed", problem } satisfies SkillStatesOutcome };
  }
}

type WithFindings = Omit<Extract<RebuildResult, { built: true }>, "skillStates">;

async function addFindings(
  { profiles, ai, questions = null, aiMs = CHILD_PROFILE_AI_MS }: ChildProfileSeams & { ai: AiClient },
  built: NewChildProfile,
  stored: { revision: number; buildToken: string },
  read: readonly LearningEvent[],
  earlier: ChildLearnerProfile["ai"],
): Promise<WithFindings> {
  const factsOnly = (findings: FindingsOutcome): WithFindings => ({ built: true, revision: stored.revision, profile: built.profile, findings });
  const keepEarlier = async (): Promise<WithFindings | null> => {
    const profile: ChildLearnerProfile = { ...built.profile, ai: earlier };
    const saved = await profiles.save({ ...built, profile }, stored);
    return saved === "changed" || "refused" in saved ? null : { built: true, revision: saved.revision, profile, findings: { outcome: "kept" } };
  };
  let compared = false;
  try {
    return await withTimeLimit(aiMs, async (signal): Promise<WithFindings> => {
      const facts = await readChildProfileAiFacts(questions, built.profile, read);
      signal.throwIfAborted();
      const askedOf = createHash("sha256").update(JSON.stringify(facts)).digest("hex");
      compared = true;
      if (earlier?.model === ai.model && earlier.askedOf === askedOf) return await keepEarlier() ?? factsOnly({ outcome: "late", dropped: [] });
      const { findings, dropped } = await writeChildProfileFindings(ai, facts, signal);
      const profile: ChildLearnerProfile = { ...built.profile, ai: { model: ai.model, findings, askedOf } };
      const saved = await profiles.save({ ...built, profile }, stored, signal);
      if (saved === "changed" || "refused" in saved) return factsOnly({ outcome: "late", dropped });
      return { built: true, revision: saved.revision, profile, findings: findings.length ? { outcome: "stored", kept: findings.length, dropped } : { outcome: "none", dropped } };
    });
  } catch (e) {
    const failed: FindingsOutcome = { outcome: "failed", problem: problemOf(e) };
    if (e instanceof SpendRefused) return await keepEarlier() ?? factsOnly(failed);
    const kept = compared || !earlier ? null : await keepEarlier().catch(() => null);
    return kept ? { ...kept, findings: failed } : factsOnly(failed);
  }
}
