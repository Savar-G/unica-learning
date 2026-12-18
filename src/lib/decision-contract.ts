export const DECISION_DEFAULT_MODEL = "typesafe/jev-1.14";

export interface DecisionModelTerms {
  provider: string;
  promptUsdPerM: number;
  completionUsdPerM: number;
  contextTokens: number;
  maxOutputTokens: number;
  read: string;
}

// External (OpenRouter Decisions API): Jev supports images only on TypeSafe's endpoint and Gemini Decision 1 is only on Google AI Studio.
export const DECISION_MODELS: Readonly<Record<string, DecisionModelTerms>> = {
  "typesafe/jev-1.14": { provider: "typesafe", promptUsdPerM: 0.042, completionUsdPerM: 0, contextTokens: 262_144, maxOutputTokens: 235_929, read: "2026-11-11" },
  "google/gemini-decision-1": { provider: "google-ai-studio", promptUsdPerM: 0.1, completionUsdPerM: 0, contextTokens: 262_144, maxOutputTokens: 235_929, read: "2026-11-11" },
};

export function decisionModelTerms(model: string): DecisionModelTerms {
  const terms = Object.hasOwn(DECISION_MODELS, model) ? DECISION_MODELS[model] : undefined;
  if (!terms) throw new Error(`the decision model ${model} is not in the pinned model table`);
  return terms;
}

export function attemptCostBound(model: string): number {
  const t = decisionModelTerms(model);
  return (t.contextTokens * t.promptUsdPerM) / 1e6 + (t.completionUsdPerM > 0 ? (t.maxOutputTokens * t.completionUsdPerM) / 1e6 : 0);
}

export function requestCostBound(client: Pick<DecisionClient, "model" | "maxAttempts">): number {
  return attemptCostBound(client.model) * client.maxAttempts;
}

export type DecisionPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/png" | "image/jpeg"; data: Uint8Array };

export type DecisionQuestion =
  | { type: "noul"; instructions: string; yes?: string; no?: string }
  | { type: "choice"; instructions: string; options: Readonly<Record<string, string>> }
  | { type: "score"; instructions: string; levels: readonly string[] };

export type DecisionAnswer =
  | { type: "noul"; yes: number; confidence: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: "score"; score: number; probabilities: number[]; confidence: number };

export interface DecisionRequest {
  input: readonly DecisionPart[];
  questions: Readonly<Record<string, DecisionQuestion>>;
  signal: AbortSignal;
  beforeSend?: () => Promise<boolean>;
}

export interface DecisionResult {
  answers: Record<string, DecisionAnswer>;
  usd: number | null;
  unpricedAttempts: number;
  costKnown: boolean;
  provider: string | null;
  id: string | null;
}

export type DecisionErrorKind = "refused" | "blocked" | "timeout" | "malformed" | "unavailable" | "price" | "cancelled";

export class DecisionError extends Error {
  readonly kind: DecisionErrorKind;
  readonly usd: number | null;
  readonly unpricedAttempts: number;
  constructor(kind: DecisionErrorKind, message: string, usd: number | null = null, unpricedAttempts = 0) {
    super(message);
    this.name = "DecisionError";
    this.kind = kind;
    this.usd = usd;
    this.unpricedAttempts = unpricedAttempts;
  }
  get costKnown(): boolean {
    return this.unpricedAttempts === 0;
  }
}

export interface DecisionClient {
  readonly model: string;
  readonly maxAttempts: number;
  decide(request: DecisionRequest): Promise<DecisionResult>;
  ready?(signal: AbortSignal): Promise<void>;
}
