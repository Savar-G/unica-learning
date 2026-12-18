import "server-only";
import { randomInt } from "node:crypto";
import type { Attempt } from "@/lib/assessment";
import type { AssessmentStatus } from "@/lib/test-api";

// External (PostgreSQL): 32-bit signed integer caps positive values at 2^31 - 1 (2,147,483,647).
export const newSeed = () => randomInt(0, 2 ** 31 - 1);

export interface AttemptRow {
  id: string;
  status: AssessmentStatus;
  started_at: string;
  last_answer_at: string | null;
  resume_until: string;
  completed_at: string | null;
}

const toMs = (time: string) => Date.parse(time);

export function toAttempt(row: AttemptRow, answeredAll?: boolean): Attempt {
  return {
    id: row.id,
    status: row.status,
    startedAt: toMs(row.started_at),
    lastAnswerAt: row.last_answer_at ? toMs(row.last_answer_at) : null,
    resumeUntil: toMs(row.resume_until),
    completedAt: row.completed_at ? toMs(row.completed_at) : null,
    ...(answeredAll === undefined ? {} : { answeredAll }),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
