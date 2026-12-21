import "server-only";
import { isDeepStrictEqual } from "node:util";
import { storedProfile, type LearnerProfile, type ProfileAi } from "@/lib/assessment";
import type { LearnerProfileStore } from "@/lib/learner-profile";

function factsOf(profile: unknown): unknown {
  const { ai: _ai, buildId: _buildId, workbookDerivedVersion: _version, ...facts } = JSON.parse(JSON.stringify(profile)) as Record<string, unknown>;
  return facts;
}

export async function paidProfileAi(store: LearnerProfileStore, assessmentId: string, facts: LearnerProfile): Promise<{ ai: ProfileAi; buildId: string } | null> {
  const stored = await store.stored(assessmentId);
  const ai = storedProfile(stored)?.ai;
  const buildId = (stored as { buildId?: unknown } | null)?.buildId;
  return ai && typeof buildId === "string" && isDeepStrictEqual(factsOf(stored), factsOf(facts)) ? { ai, buildId } : null;
}
