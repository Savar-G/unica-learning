import "server-only";
import { memoryAvailable } from "@/lib/maya-memory-settings";
import { monitorProduct } from "@/lib/product-monitoring";
import { randomInt, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiClient } from "@/lib/ai-client";
import { mayaAiClient } from "@/lib/maya-ai-route";
import { assessmentQuestionReader } from "@/lib/assessment-questions";
import { rebuildChildProfile } from "@/lib/child-profile";
import { childProfileAiClient, type QuestionReader } from "@/lib/child-profile-ai";
import { childProfileStore } from "@/lib/child-profile-store";
import type { Database } from "@/lib/database";
import type { MailTransport } from "@/lib/email-delivery";
import { learningEvents } from "@/lib/learning-events";
import { learningEventStore } from "@/lib/learning-events-store";
import { mayaCalls, FAKE_MODEL_ID, type CallSeams, type OwedAlerts, type CallModelOptions, type MayaCalls, type SpendCall } from "@/lib/maya-call";
import { callAlerts } from "@/lib/maya-call-alert";
import { mayaAlertLedger } from "@/lib/maya-call-alert-store";
import { writeNoteAfterCall } from "@/lib/maya-call-note-server";
import { mayaCallStore, mayaConnectionLog } from "@/lib/maya-call-store";
import { mayaChatStreamEnabled } from "@/lib/maya-chat-stream-activation";
import { conversationalMayaModel, type MayaModel } from "@/lib/maya-model";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import { aiTalkReviewer, REVIEW_DEFAULT_MODEL, type TalkReviewer } from "@/lib/maya-talk-review";
import { aiMathReviewer, MATH_REVIEW_DEFAULT_MODEL, MATH_REVIEW_RETRY_DEFAULT_MODEL, type MathReviewer } from "@/lib/maya-math-review";
import { wordingHistoryStore } from "@/lib/maya-wording-history-store";
import { chargeOf, type SpendLedger } from "@/lib/maya-spend";
import { profileAi } from "@/lib/maya-spend-ai";
import { mayaCallSpend, mayaSpendLedger, meteredClient, preparedClient } from "@/lib/maya-spend-server";
import { teachingReader } from "@/lib/maya-memory-server";
import { workbookStore } from "@/lib/workbook-store";

type Env = Readonly<Record<string, string | undefined>>;

const siteOrigin = (env: Env) => env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "") || "https://unicalearning.com";

export function callModel(id: string | null, env: Env = process.env, metered?: { ledger: SpendLedger; call: SpendCall; newId: () => string } & CallModelOptions): MayaModel | null {
  const client = metered?.prepared
    ? preparedClient(env, metered.prepared.budget, metered.prepared.handle, { charge: chargeOf(metered.call), callId: metered.call.id, diagnosticHandleId: metered.prepared.diagnosticHandleId })
    : metered ? meteredClient(env, metered.ledger, { charge: chargeOf(metered.call), callId: metered.call.id, budgetKey: metered.call.budgetKey, newId: metered.newId, safetyRead: metered.safetyRead }, "model") : mayaAiClient(env);
  if (id === null) return client ? conversationalMayaModel(client) : ruleConversationalModel();
  if (id === FAKE_MODEL_ID) return ruleConversationalModel();
  return client && client.model === id ? conversationalMayaModel(client) : null;
}

export function callReviewer(modelId: string, env: Env = process.env, metered?: { ledger: SpendLedger; call: SpendCall; newId: () => string }): TalkReviewer | null {
  if (modelId === FAKE_MODEL_ID) return null;
  const model = env.MAYA_REVIEW_MODEL?.trim() || REVIEW_DEFAULT_MODEL;
  const client = metered ? meteredClient(env, metered.ledger, { charge: chargeOf(metered.call), callId: metered.call.id, budgetKey: metered.call.budgetKey, newId: metered.newId }, "review", model) : mayaAiClient(env, model, { usage: { feature: "maya_review" } });
  return client ? aiTalkReviewer(client) : null;
}

export function callMathReviewer(modelId: string, env: Env = process.env, metered?: { ledger: SpendLedger; call: SpendCall; newId: () => string }): MathReviewer | null {
  if (modelId === FAKE_MODEL_ID) return null;
  const clientOf = (model: string) => metered ? meteredClient(env, metered.ledger, { charge: chargeOf(metered.call), callId: metered.call.id, budgetKey: metered.call.budgetKey, newId: metered.newId }, "review", model) : mayaAiClient(env, model, { usage: { feature: "maya_review" } });
  const client = clientOf(env.MAYA_MATH_REVIEW_MODEL?.trim() || MATH_REVIEW_DEFAULT_MODEL);
  const retry = clientOf(env.MAYA_MATH_REVIEW_RETRY_MODEL?.trim() || MATH_REVIEW_RETRY_DEFAULT_MODEL);
  return client ? aiMathReviewer(client, undefined, retry ? { client: retry } : undefined) : null;
}

async function isTestFamily(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw new Error(`test family check: ${error.message}`);
  return data !== null;
}

async function rebuild(db: SupabaseClient<Database>, env: Env, ledger: SpendLedger, childId: string, options: { factsOnly?: boolean; call?: SpendCall } = {}): Promise<boolean> {
  try {
    const usage = { feature: "child_profile" as const, parentId: options.call?.parentId, childId, source: options.call ? { kind: "maya_call", id: options.call.id } : null };
    const plain = options.factsOnly ? null : childProfileAiClient(env, usage);
    const { ai, keepFindings } = plain && options.call && plain.model !== "fake"
      ? await profileAi(ledger, options.call, () => randomUUID(), (hooks) => aiClient(env, undefined, { ...hooks, usage })!)
      : { ai: plain, keepFindings: false };
    const workbooks = workbookStore(db);
    const tests = assessmentQuestionReader(db);
    const questions: QuestionReader = { question: (ref) => (ref.source === "workbook" ? workbooks.question(ref) : tests.question(ref)) };
    const result = await rebuildChildProfile(childId, { profiles: childProfileStore(db), events: learningEventStore(db), ai, keepFindings, questions });
    return result.built === true;
  } catch {
    monitorProduct("maya.recovery_failed", { callId: options.call?.id, step: "profile" });
    return false;
  }
}

export function callSeams(db: SupabaseClient<Database>, options: { env?: Env; origin?: string; rebuild?: CallSeams["rebuild"]; transport?: MailTransport } = {}): CallSeams & { alerts: OwedAlerts } {
  const env = options.env ?? process.env;
  const ledger = mayaSpendLedger(db, { env });
  const meter = (call: SpendCall | undefined, how?: CallModelOptions) => (call ? { ledger, call, newId: () => randomUUID(), ...how } : undefined);
  return {
    tutorFamilies: env.MAYA_TUTOR_FAMILIES === "on",
    ...(memoryAvailable(env.MAYA_MEMORY) ? { teaching: teachingReader(db, memoryAvailable(env.MAYA_MEMORY_VOICE)) } : {}),
    streamChat: mayaChatStreamEnabled(env.MAYA_CHAT_STREAMING_ENABLED, Date.now()),
    alerts: callAlerts({ ledger: mayaAlertLedger(db), to: env.SIGNUP_NOTIFY_EMAIL || null, origin: options.origin ?? siteOrigin(env), transport: options.transport }),
    store: mayaCallStore(db),
    connections: mayaConnectionLog(db),
    history: wordingHistoryStore(db),
    events: learningEvents(learningEventStore(db)),
    rebuild: options.rebuild ?? ((childId, o) => rebuild(db, env, ledger, childId, o)),
    model: (id, call, how) => callModel(id, env, meter(call, how)),
    reviewer: (modelId, call) => callReviewer(modelId, env, meter(call)),
    mathReviewer: (modelId, call) => callMathReviewer(modelId, env, meter(call)),
    spend: mayaCallSpend(ledger, () => randomUUID()),
    isTestFamily: (parentId) => isTestFamily(db, parentId),
    note: writeNoteAfterCall(db, { ledger }),
    clock: () => Date.now(),
    newId: () => randomUUID(),
    seed: () => randomInt(0, 2 ** 32),
  };
}

export const callsOn = (db: SupabaseClient<Database>, options?: Parameters<typeof callSeams>[1]): MayaCalls => mayaCalls(callSeams(db, options));
