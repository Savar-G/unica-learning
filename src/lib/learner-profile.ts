import "server-only";
import type { AiClient } from "@/lib/ai-client";
import { learnerProfile, type LearnerProfile, type ProfileAi, type ProfileLearning } from "@/lib/assessment";
import { PROFILE_AI_MS, profileAiClient, writeProfileAi } from "@/lib/learner-profile-ai";
import { loadReportInputs, type ReportInputs, type ReportReader } from "@/lib/report-loading";
import { secretKeyReportReader } from "@/lib/report-loading-server";
import { adminClient } from "@/lib/supabase-auth";
import { learnerProfileStore } from "@/lib/learner-profile-store";
import { paidProfileAi } from "@/lib/paid-profile-ai";

export interface NewProfile {
  assessmentId: string;
  parentId: string;
  childId: string;
  profile: LearnerProfile;
}

export interface LearnerProfileStore {
  learning(childId: string): Promise<ProfileLearning | null>;
  latestFinished(childId: string): Promise<string | null>;
  stored(assessmentId: string): Promise<unknown>;
  save(profile: NewProfile): Promise<string>;
  saveAi(profile: NewProfile, buildId: string): Promise<boolean>;
}

export interface ProfileBuild extends NewProfile {
  buildId: string;
  ai?: ProfileAi;
}

export interface ProfileAiOptions {
  ai?: AiClient | null;
  aiMs?: number;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function storeProfileFacts(
  store: LearnerProfileStore,
  inputs: Pick<ReportInputs, "assessment" | "profileAnswers">,
): Promise<ProfileBuild | null> {
  const { assessment: a } = inputs;
  const profile = learnerProfile({ placement: a.placement, answers: inputs.profileAnswers(), help: a.help, learning: await store.learning(a.childId) });
  if (!profile) return null;
  const owned = { assessmentId: a.id, parentId: a.parentId, childId: a.childId, profile };
  const paid = await paidProfileAi(store, a.id, profile);
  return paid ? { ...owned, ...paid } : { ...owned, buildId: await store.save(owned) };
}

export async function addProfileAi(store: LearnerProfileStore, build: ProfileBuild, { ai = null, aiMs = PROFILE_AI_MS }: ProfileAiOptions = {}): Promise<LearnerProfile> {
  const { buildId, profile: facts, ai: paid, ...owner } = build;
  if (paid) return { ...facts, ai: paid };
  if (!ai) return facts;
  let written;
  try {
    const ownedAi = ai.withUsage?.({ parentId: owner.parentId, childId: owner.childId, source: { kind: "assessment", id: owner.assessmentId } }) ?? ai;
    written = await writeProfileAi(ownedAi, facts, aiMs);
  } catch (e) {
    console.error("[profile] AI failed", owner.assessmentId, message(e));
    return facts;
  }
  if (written.dropped.length) console.info("[profile] AI parts dropped", owner.assessmentId, JSON.stringify(written.dropped));
  if (Object.keys(written.ai).length === 0) return facts;
  const profile: LearnerProfile = { ...facts, ai: written.ai };
  if (await store.saveAi({ ...owner, profile }, buildId)) return profile;
  console.info("[profile] AI parts not stored: a later build replaced the profile", owner.assessmentId);
  return facts;
}

export async function storeLearnerProfile(
  store: LearnerProfileStore,
  inputs: Pick<ReportInputs, "assessment" | "profileAnswers">,
  options: ProfileAiOptions = {},
): Promise<LearnerProfile | null> {
  const build = await storeProfileFacts(store, inputs);
  return build && addProfileAi(store, build, options);
}

export interface RebuildOptions extends ProfileAiOptions {
  reader?: ReportReader;
  store?: LearnerProfileStore;
}

function seams({ reader, store, ai, aiMs }: RebuildOptions) {
  const withAi = { ai: ai === undefined ? profileAiClient() : ai, aiMs };
  if (reader && store) return { reader, store, ...withAi };
  const admin = adminClient();
  if (!admin) return null;
  return { reader: reader ?? secretKeyReportReader(admin), store: store ?? learnerProfileStore(admin), ...withAi };
}

const noComparison = () => Promise.reject(new Error("the learner profile reads no comparison"));

export async function rebuildLearnerProfile(assessmentId: string, options: RebuildOptions = {}): Promise<LearnerProfile | null> {
  const db = seams(options);
  if (!db) return null;
  const inputs = await loadReportInputs(db.reader, assessmentId, noComparison);
  return inputs ? storeLearnerProfile(db.store, inputs, db) : null;
}

export async function rebuildLatestProfile(childId: string, options: RebuildOptions = {}): Promise<LearnerProfile | null> {
  const db = seams(options);
  if (!db) return null;
  try {
    const latest = await db.store.latestFinished(childId);
    return latest ? await rebuildLearnerProfile(latest, db) : null;
  } catch (e) {
    console.error("[profile] rebuild failed", childId, e instanceof Error ? e.message : String(e));
    return null;
  }
}
