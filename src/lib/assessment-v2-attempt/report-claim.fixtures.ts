// Test fixtures of the report email and the save link (UNI-345): the memory attempt, claim and report-claim stores over
// one clock, with a seeded attempt and its token.
import { randomUUID } from "node:crypto";
import { memoryClaimV2Store } from "./claim-store";
import { memoryAssessmentV2Store } from "./memory-store";
import type { DeliveryState, ReportDeliveryStore } from "./report-delivery-store";
import { memoryReportClaimStore } from "./report-claim-store";
import { generateAttemptToken, hashAttemptToken } from "./token";
import type { AttemptV2Row } from "./types";

export const LINK_SECRET = "test-report-claim-key";
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const T0 = Date.parse("2026-12-05T17:00:00.000Z");
export const GOALS = { goal: "catch_up", feeling: "okay", help: "parent" } as const;
export const BC = { country: "CA", subdivision: "BC" } as const;
export const reportProfile = (email: string, firstName = "Asha") => ({ email, firstName: firstName.trim(), province: "BC" as const, ...BC, goals: GOALS });

export interface AttemptSeed { status?: AttemptV2Row["status"]; startedAt?: string; resumeUntil?: string; parentId?: string | null; childId?: string | null }

export function reportClaimEnv({ beforeRecord }: { beforeRecord?: () => Promise<void> } = {}) {
  const clock = { now: T0 };
  const attempts = memoryAssessmentV2Store();
  const claims = memoryClaimV2Store(attempts);
  const reports = memoryReportClaimStore(attempts, claims, { clock: () => clock.now, beforeRecord });
  const receipts = new Map<string, { attemptId: string; parentId: string | null; state: DeliveryState }>();
  const deliveries: ReportDeliveryStore = {
    async start(attemptId, parentId) {
      if (parentId) {
        const active = [...receipts].find(([, row]) => row.attemptId === attemptId && row.parentId === parentId && row.state !== "failed");
        if (active) return active[1].state === "sent" ? { status: "sent" } : { status: "sending", id: active[0] };
      }
      const id = randomUUID();
      receipts.set(id, { attemptId, parentId, state: "sending" });
      return { status: "started", id };
    },
    async finish(id, state) {
      const row = receipts.get(id);
      if (row?.state === "sending") row.state = state;
    },
    async read(attemptId, id) {
      const row = receipts.get(id);
      return row?.attemptId === attemptId ? row.state : null;
    },
  };
  const seed = (s: AttemptSeed = {}) => {
    const id = randomUUID();
    const token = generateAttemptToken();
    const status = s.status ?? "completed";
    attempts.attempts.set(id, {
      id, accessTokenHash: hashAttemptToken(token), grade: 4, seed: 7, rulesVersion: "r1", rules: { version: "r1" } as unknown as AttemptV2Row["rules"],
      ladderVersions: [], startedAt: s.startedAt ?? new Date(T0 - HOUR).toISOString(), resumeUntil: s.resumeUntil ?? new Date(T0 + 23 * HOUR).toISOString(),
      status, lastAnswerAt: null, completedAt: status === "completed" ? new Date(T0).toISOString() : null,
      result: status === "completed" ? ({ placedLevelId: "2" } as unknown as AttemptV2Row["result"]) : null,
      flags: status === "completed" ? ({ answerCount: 1 } as unknown as AttemptV2Row["flags"]) : null,
      parentId: s.parentId ?? null, childId: s.childId ?? null, claimedAt: s.parentId ? new Date(T0).toISOString() : null, reportOnly: false,
    });
    attempts.answers.set(id, []);
    return { id, token };
  };
  const addParent = (email: string, name = "Priya") => {
    const id = randomUUID();
    reports.authEmails.set(id, email.toLowerCase());
    reports.parents.set(id, { id, name, email: email.toLowerCase(), createdAt: new Date(T0 - DAY).toISOString() });
    return id;
  };
  const addChild = (parentId: string, firstName: string) => {
    const id = randomUUID();
    claims.children.set(id, { id, parent_id: parentId, first_name: firstName, grade: 4, province: "BC", country: null, subdivision: null, learning_goal: null, math_feeling: null, math_help: null });
    return id;
  };
  return { clock, attempts, claims, reports, deliveries, seed, addParent, addChild };
}
