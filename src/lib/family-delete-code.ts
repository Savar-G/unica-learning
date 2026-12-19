import { randomInt } from "node:crypto";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { founderEmail } from "@/lib/email-brand";
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import { DELETE_CODE_LENGTH, type FamilyDeleteStore, type ProveCode } from "@/lib/family-delete";
import { hashPin, matches } from "@/lib/parent-pin";

// External (Supabase Auth): email OTPs share one Magic link template and expiry and always mint a sign-in session, requiring custom scoped codes.

export const DELETE_CODE_POLICY = { ttlMs: 10 * 60_000, perWindow: 3, windowMs: 60 * 60_000, perDay: 6, dayMs: 24 * 60 * 60_000 } as const;
export interface DeleteCodePolicy { ttlMs: number; perWindow: number; windowMs: number; perDay: number; dayMs: number }

export type DeleteCodeBegin = { kind: "ok" } | { kind: "too_many" | "locked"; until: number };

export interface DeleteCodeStore {
  begin(parent: string, hash: string, policy: DeleteCodePolicy): Promise<DeleteCodeBegin>;
  read(parent: string): Promise<string | null>;
  spend(parent: string, hash: string): Promise<boolean>;
}

export type DeleteCodeResult =
  | { ok: true; sentTo: string; unsure: boolean }
  | { ok: false; error: "no_confirmed_email" | "protected" | "busy" | "plan_start" | "not_found" | "unavailable" | "email_failed" }
  | { ok: false; error: "too_many" | "locked"; retryAt: number };

export interface DeleteCodeSeams {
  action?: { child: string };
  codes: DeleteCodeStore;
  store: Pick<FamilyDeleteStore, "check">;
  send(message: EmailMessage): Promise<SendResult>;
  configProblem(): string | null;
  newCode?: () => string;
  policy?: DeleteCodePolicy;
}

const randomCode = () => String(randomInt(0, 10 ** DELETE_CODE_LENGTH)).padStart(DELETE_CODE_LENGTH, "0");

const bound = (parent: string, email: string, code: string, action?: { child: string }) => [action ? `child_delete:${action.child.toLowerCase()}` : "family_delete", parent.toLowerCase(), email.trim().toLowerCase(), code].join("\n");

export async function requestDeleteCode(parent: string, account: { email: string | null | undefined; confirmed: boolean }, { codes, store, send, configProblem, newCode = randomCode, policy = DELETE_CODE_POLICY, action }: DeleteCodeSeams): Promise<DeleteCodeResult> {
  if (!account.email || !account.confirmed) return { ok: false, error: "no_confirmed_email" };
  const ready = await store.check(parent);
  if (ready === "missing") return { ok: false, error: "not_found" };
  if (ready !== "ready") return { ok: false, error: ready };
  const problem = configProblem();
  if (problem) {
    console.error("[family-delete] code email cannot go", problem);
    return { ok: false, error: "unavailable" };
  }

  const code = newCode();
  const hash = await hashPin(bound(parent, account.email, code, action));
  const begun = await codes.begin(parent, hash, policy);
  if (begun.kind !== "ok") return { ok: false, error: begun.kind, retryAt: begun.until };

  const sent = await send({ sender: { to: "parent", from: "results-founders" }, to: account.email, replyTo: SUPPORT_EMAIL, ...deleteCodeEmail(code, !!action) });
  if (sent.status === "refused") {
    await codes.spend(parent, hash).catch(() => false);
    console.error("[family-delete] code email refused");
    return { ok: false, error: "email_failed" };
  }
  return { ok: true, sentTo: account.email, unsure: sent.status === "unknown" };
}

export function codeProof(codes: Pick<DeleteCodeStore, "read" | "spend">, parent: string, email: string, action?: { child: string }): ProveCode {
  return async (code) => {
    const hash = await codes.read(parent);
    if (!hash) return "ended";
    if (!(await matches(bound(parent, email, code, action), hash))) return "wrong";
    return (await codes.spend(parent, hash)) ? "ok" : "ended";
  };
}

export function deleteCodeEmail(code: string, child = false) {
  const duration = DELETE_CODE_POLICY.ttlMs / 60_000;
  if (child) {
    return founderEmail({
      subject: "Your code to delete one child from Unica Learning",
      preview: "Enter this code only if you asked to delete one child.",
      paragraphs: [
        "Someone signed in to your account and asked to delete one child. This stops that child's workbook plan and removes that child's data. Your account and your other children stay. You can't undo this.",
        `If this wasn't you, don't enter the code and don't give it to anyone. Someone else may be signed in, so change your password now and email ${SUPPORT_EMAIL}.`,
        `If it was you, enter this code on that child's delete form. It ends in ${duration} minutes and works once.`,
      ],
      action: { code },
      why: "You get this email because someone asked to delete one child on your account page.",
    });
  }
  return founderEmail({
    subject: "Your code to delete your Unica Learning family account",
    preview: "Enter this code only if you asked to delete your family's account.",
    paragraphs: [
      "Someone signed in to your account and asked to delete your family's account. A delete stops every workbook plan and removes your family's data. You can't undo this.",
      `If this wasn't you, don't enter the code and don't give it to anyone. Your family's account stays as it is. Someone else may be signed in, so change your password now and email ${SUPPORT_EMAIL}.`,
      `If it was you, enter this code on your account page. It ends in ${duration} minutes and works once.`,
    ],
    action: { code },
    why: "You get this email because someone asked to delete the family account on your account page.",
  });
}
