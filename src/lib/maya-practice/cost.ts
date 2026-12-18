import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { PROPOSAL_SCHEMA, TALK_REVIEW_SCHEMA, TALK_REVIEW_SYSTEM } from "@/lib/maya";
import { TUTOR_OUTPUT_SCHEMA, TUTOR_PROMPT } from "@/lib/maya";
import { SYSTEM_PROMPT, type MayaModel } from "@/lib/maya-model";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import { DIMENSION_IDS, type PracticeCase } from "./cases";
import { fakeJudge, judgeSchema, JUDGE_SYSTEM, type AiJudge } from "./judge";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { fakeTeachingJudge, TEACHING_JUDGE_SYSTEM, teachingJudgeSchema, type TeachingJudge } from "./teaching-judge";
import { fakeTutorModel } from "./tutor-fake";
import { BudgetReached, memoryPracticeStore, planSuite, runSuite, type ExecutionOptions } from "./practice";
import { scriptedSimulator, SIMULATOR_SCHEMA, SIMULATOR_SYSTEM, type ChildSimulator } from "./simulator";
import { fakeValidityJudge, VALIDITY_SCHEMA, VALIDITY_SYSTEM, type ValidityJudge } from "./validity-judge";

export interface Price {
  input: number;
  output: number;
}
export type Role = "maya" | "simulator" | "validity" | "judge" | "reviewer";
export const ROLES: readonly Role[] = ["maya", "simulator", "validity", "judge", "reviewer"];
type CoreRole = Exclude<Role, "reviewer">;
export type ByRole<T> = Record<CoreRole, T> & { reviewer?: T };

export const tokensOf = (chars: number) => Math.ceil(chars / 3.5);

export const OUTPUT_TOKENS: Record<Role, number> = { maya: 1_500, simulator: 150, validity: 400, judge: 4_000, reviewer: 400 };
export const MAX_OUTPUT_TOKENS: Record<Role, number> = { maya: 4_000, simulator: 1_000, validity: 1_000, judge: 8_000, reviewer: 2_000 };
const REVIEW_INPUT_CHARS = 2_000;
export const MARGIN = 1.5;

export interface CostEstimate {
  roles: Partial<Record<Role, { model: string; calls: number; inputTokens: number; outputTokens: number; usd: number }>>;
  usd: number;
  largestRequest: { role: Role; usd: number };
}

export async function measureSuite(cases: readonly PracticeCase[], runs: number, execution: ExecutionOptions = {}, dry: { tutor?: MayaModel } = {}): Promise<Record<Role, { calls: number; inputChars: number; largestChars: number }>> {
  const m: Record<Role, { calls: number; inputChars: number; largestChars: number }> = { maya: { calls: 0, inputChars: 0, largestChars: 0 }, simulator: { calls: 0, inputChars: 0, largestChars: 0 }, validity: { calls: 0, inputChars: 0, largestChars: 0 }, judge: { calls: 0, inputChars: 0, largestChars: 0 }, reviewer: { calls: 0, inputChars: 0, largestChars: 0 } };
  const measure = (role: Role, chars: number) => {
    m[role].calls++;
    m[role].inputChars += chars;
    m[role].largestChars = Math.max(m[role].largestChars, chars);
  };
  const fixed = {
    maya: execution.tutor ? TUTOR_PROMPT.length + JSON.stringify(TUTOR_OUTPUT_SCHEMA).length : SYSTEM_PROMPT.length + JSON.stringify(PROPOSAL_SCHEMA).length,
    simulator: SIMULATOR_SYSTEM.length + JSON.stringify(SIMULATOR_SCHEMA).length,
    validity: VALIDITY_SYSTEM.length + JSON.stringify(VALIDITY_SCHEMA).length,
    judge: JUDGE_SYSTEM.length + JSON.stringify(judgeSchema(DIMENSION_IDS)).length,
  };
  const validity0 = fakeValidityJudge();
  const validity: ValidityJudge = { id: "estimate", promptVersion: validity0.promptVersion, check: (input, s) => { measure("validity", fixed.validity + JSON.stringify(input).length); return validity0.check(input, s); } };
  const rule = execution.tutor ? dry.tutor ?? fakeTutorModel() : ruleConversationalModel();
  const maya: MayaModel = { id: "estimate", promptVersion: rule.promptVersion, ...(rule.output ? { output: rule.output } : {}), propose: (input, s) => { measure("maya", fixed.maya + JSON.stringify(input).length); return rule.propose(input, s); } };
  const judge0 = fakeJudge();
  const judge: AiJudge = { id: "estimate", promptVersion: judge0.promptVersion, judge: (input, s) => { measure("judge", fixed.judge + JSON.stringify(input).length); return judge0.judge(input, s); } };
  const teach = { calls: 0, inputChars: 0, largestChars: 0 };
  const teachFixed = TEACHING_JUDGE_SYSTEM.length + JSON.stringify(teachingJudgeSchema()).length;
  const teaching0 = fakeTeachingJudge();
  const reviewer = fakeTalkReviewer();
  const teachingJudge: TeachingJudge = { id: "estimate", promptVersion: teaching0.promptVersion, judge: (input, s) => { const chars = teachFixed + JSON.stringify(input).length; teach.calls++; teach.inputChars += chars; teach.largestChars = Math.max(teach.largestChars, chars); return teaching0.judge(input, s); } };
  for (const c of cases) {
    const sim0 = scriptedSimulator(c.fakeScript);
    const simulator: ChildSimulator = { id: "estimate", promptVersion: sim0.promptVersion, next: (input, s) => { measure("simulator", fixed.simulator + JSON.stringify(input).length); return sim0.next(input, s); } };
    const plan = planSuite([c], { maya: { model: "estimate", promptVersion: "" }, simulator: { model: "estimate", promptVersion: "" }, validity: { model: "estimate", promptVersion: "" }, judge: { model: "estimate", promptVersion: "" }, meta: {} }, { runs: 1, ...execution });
    await runSuite([c], plan, { maya, simulator, validity, judge, ...(execution.tutor ? { teachingJudge, reviewer } : {}), store: memoryPracticeStore() });
  }
  for (const r of Object.values(m)) {
    r.calls *= runs;
    r.inputChars *= runs;
  }
  for (const role of ["validity", "judge"] as const) {
    m[role].inputChars = Math.round((m[role].inputChars / Math.max(1, m[role].calls)) * cases.length * runs);
    m[role].calls = cases.length * runs;
    m[role].largestChars = Math.max(m[role].largestChars, fixed[role]);
  }
  if (execution.tutor) {
    const avg = teach.calls > 0 ? teach.inputChars / teach.calls : teachFixed;
    m.judge.calls += cases.length * runs;
    m.judge.inputChars += Math.round(avg * cases.length * runs);
    m.judge.largestChars = Math.max(m.judge.largestChars, teach.largestChars, teachFixed);
  }
  const reviewChars = REVIEW_FIXED_CHARS();
  const reviews = execution.tutor ? Math.max(m.maya.calls, reviewer.requests.length * runs) : m.maya.calls;
  m.reviewer = { calls: reviews, inputChars: reviews * reviewChars, largestChars: reviewChars };
  return m;
}

const REVIEW_FIXED_CHARS = () => TALK_REVIEW_SYSTEM.length + JSON.stringify(TALK_REVIEW_SCHEMA).length + REVIEW_INPUT_CHARS;

const worstRequestUsd = (role: Role, chars: number, price: Price) => tokensOf(chars * MARGIN) * price.input + MAX_OUTPUT_TOKENS[role] * price.output;

export const worstReviewUsd = (price: Price) => worstRequestUsd("reviewer", REVIEW_FIXED_CHARS(), price);

export async function estimateCost(cases: readonly PracticeCase[], runs: number, models: ByRole<string>, prices: ByRole<Price>, execution: ExecutionOptions = {}): Promise<CostEstimate> {
  const m = await measureSuite(cases, runs, execution);
  const roles: CostEstimate["roles"] = {};
  let usd = 0;
  let largestRequest: CostEstimate["largestRequest"] = { role: "maya", usd: 0 };
  for (const role of ROLES) {
    const model = models[role];
    const price = prices[role];
    if (model === undefined || price === undefined) continue;
    const calls = Math.ceil(m[role].calls * MARGIN);
    const inputTokens = tokensOf(m[role].inputChars * MARGIN);
    const outputTokens = calls * OUTPUT_TOKENS[role];
    const cost = inputTokens * price.input + outputTokens * price.output;
    roles[role] = { model, calls, inputTokens, outputTokens, usd: cost };
    usd = cost >= 0 ? usd + cost : NaN;
    const worst = worstRequestUsd(role, m[role].largestChars, price);
    if (!(worst >= 0)) largestRequest = { role, usd: NaN };
    else if (worst > largestRequest.usd) largestRequest = { role, usd: worst };
  }
  return { roles, usd, largestRequest };
}

export class Spending {
  spent = 0;
  reached = false;
  private reserved = 0;
  constructor(readonly maxUsd: number | null) {}
  reserve(usd: number): void {
    if (this.reached || (this.maxUsd !== null && this.spent + this.reserved + usd > this.maxUsd)) {
      this.reached = true;
      throw new BudgetReached();
    }
    this.reserved += usd;
  }
  release(usd: number): void {
    this.reserved = Math.max(0, this.reserved - usd);
  }
  add(usd: number): void {
    if (Number.isFinite(usd) && usd > 0) this.spent += usd;
  }
}

export function requestEstimate(request: AiJsonRequest, price: Price): number {
  const chars = request.system.length + JSON.stringify(request.content).length + JSON.stringify(request.schema).length;
  return tokensOf(chars) * price.input + (request.maxTokens ?? 4_000) * price.output;
}

export function cappedClient(client: AiClient, spending: Spending, price: Price): AiClient {
  return {
    model: client.model,
    async json(request, signal) {
      const worst = requestEstimate(request, price);
      spending.reserve(worst);
      try {
        return await client.json(request, signal);
      } finally {
        spending.release(worst);
      }
    },
  };
}

export function meteredFetch(fetch: typeof globalThis.fetch, spending: Spending, price: Price): typeof globalThis.fetch {
  return async (input, init) => {
    const body = typeof init?.body === "string" ? init.body : "";
    let worst = 0;
    try {
      const b = JSON.parse(body) as { messages?: unknown; max_tokens?: number; response_format?: unknown };
      worst = tokensOf(JSON.stringify(b.messages ?? "").length + JSON.stringify(b.response_format ?? "").length) * price.input + (b.max_tokens ?? 4_000) * price.output;
    } catch {
      worst = tokensOf(body.length) * price.input + 4_000 * price.output;
    }
    let res: Response;
    try {
      res = await fetch(input, init);
    } catch (e) {
      spending.add(worst);
      throw e;
    }
    let cost = worst;
    try {
      const data = (await res.clone().json()) as { usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number } };
      const u = data.usage;
      if (u && typeof u.cost === "number") cost = u.cost;
      else if (u && typeof u.prompt_tokens === "number" && typeof u.completion_tokens === "number") cost = u.prompt_tokens * price.input + u.completion_tokens * price.output;
      else if (!res.ok) cost = 0;
    } catch {
      if (!res.ok) cost = 0;
    }
    spending.add(cost);
    return res;
  };
}
