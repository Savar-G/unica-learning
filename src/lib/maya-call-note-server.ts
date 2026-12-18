import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AiClient } from "@/lib/ai-client";
import { callNotes, noteAiClient, noteStep, type CallNote, type CallNotes, type ChildNames, type NoteStep } from "@/lib/maya-call-note";
import { mayaCallNoteStore } from "@/lib/maya-call-note-store";
import { NOTE_FAKE_MODEL } from "@/lib/maya-call-note-fake";
import type { CallRecord } from "@/lib/maya-call";
import { getsNoParentNotes } from "@/lib/maya-chat";
import { chargeOf, type SpendLedger } from "@/lib/maya-spend";
import { meteredClient } from "@/lib/maya-spend-server";
import { randomUUID } from "node:crypto";
import type { NewLearningEvent } from "@/lib/learning-events";
import type { QuestionPackage } from "@/lib/question-package";

async function isTestFamily(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const [test, rehearsal] = await Promise.all([
    db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle(),
    db.from("maya_chat_families").select("parent_id").eq("parent_id", parentId).eq("rehearsal", true).maybeSingle(),
  ]);
  if (test.error || rehearsal.error) throw new Error(`test family check: ${(test.error ?? rehearsal.error)!.message}`);
  return getsNoParentNotes({ test: test.data !== null, rehearsal: rehearsal.data !== null });
}

async function childNames(db: SupabaseClient<Database>, childId: string): Promise<ChildNames | null> {
  const { data, error } = await db.from("children").select("first_name, former_names").eq("id", childId).maybeSingle();
  if (error) console.error("[call note] child name lookup failed", error.message);
  return error || !data ? null : { firstName: data.first_name, formerNames: data.former_names };
}

export function serverCallNotes(admin: SupabaseClient<Database>, options: { codeOnly?: boolean; ai?: AiClient | null } = {}): CallNotes {
  return callNotes({
    store: mayaCallNoteStore(admin),
    ai: options.codeOnly ? null : options.ai !== undefined ? options.ai : noteAiClient(),
    isTestFamily: (p) => isTestFamily(admin, p),
    childNames: (id) => childNames(admin, id),
    clock: () => Date.now(),
  });
}

export function writeNoteAfterCall(admin: SupabaseClient<Database>, options: { codeOnly?: boolean; ledger?: SpendLedger } = {}) {
  const plain = serverCallNotes(admin, options);
  const ledger = options.ledger;
  return async ({ call, package: pkg, event }: { call: CallRecord; package: QuestionPackage; event: NewLearningEvent | null }): Promise<NoteStep> => {
    const ai = ledger && !options.codeOnly ? noteAiClient() : null;
    const metered = ledger && ai && ai.model !== NOTE_FAKE_MODEL
      ? meteredClient(process.env, ledger, { charge: chargeOf(call), callId: call.id, newId: () => randomUUID() }, "note") : undefined;
    const notes = metered ? serverCallNotes(admin, { ai: metered }) : plain;
    const result = await notes.write({ call, package: pkg, event });
    return noteStep(result, call.id);
  };
}

export async function parentCallNotes(session: SupabaseClient<Database>, parentId: string, limit = 50): Promise<CallNote[]> {
  return mayaCallNoteStore(session).list(parentId, limit);
}
