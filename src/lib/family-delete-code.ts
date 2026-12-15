import { randomInt } from "node:crypto";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { founderEmail } from "@/lib/email-brand";
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import { DELETE_CODE_LENGTH, type FamilyDeleteStore, type ProveCode } from "@/lib/family-delete";
import { hashPin, matches } from "@/lib/parent-pin";

// The one-time code that confirms a family delete (D-255, #603). It replaces the password of D-247: a signed-in session can
// set a new password, and a Google parent has none. The code proves that this person can read the account's email.
//
// It is ours and not Supabase's email code. Supabase's code is a sign-in: its email is the "Magic link" template that signup
// shows, so it could not say what it is for; it lives for mailer_otp_exp (1 hour here, shared with signup); and a sign-in code
// would also confirm a delete. Here the server makes the code, the database holds only a salted scrypt hash, and the hash
// covers this action, this parent and this address, so a code works for nothing else. A code goes only to the address the Auth
// server gives for the session, and a change of that address needs a code from the old address too (docs/assessment-deletion.md).
//
// The tries are the delete's own count (5, then 15 minutes locked, src/lib/family-delete.ts). Asking for a code never resets
// them. Every code ends before a lock does, so a lock always needs a new code, and asking is refused during a lock.
//
// The email goes through sendEmail with no ledger, so no copy of the code is kept (email_copies); the limit below is its guard.
//
// The module has no Next.js or database import. Seams: the store (src/lib/family-delete-server.ts, and
// src/lib/family-delete-memory.ts for tests) and `send`.

/** 3 sends in any hour and 6 in any day, so a guesser has few live codes and the parent gets an email for each. */
export const DELETE_CODE_POLICY = { ttlMs: 10 * 60_000, perWindow: 3, windowMs: 60 * 60_000, perDay: 6, dayMs: 24 * 60 * 60_000 } as const;
export interface DeleteCodePolicy { ttlMs: number; perWindow: number; windowMs: number; perDay: number; dayMs: number }

export type DeleteCodeBegin = { kind: "ok" } | { kind: "too_many" | "locked"; until: number };

export interface DeleteCodeStore {
  /**
   * In one step under the parent's row lock, by the database's clock read after that lock: refused during a lock and past the
   * limits, else counts the send and puts this hash in place of any code before it. It takes no time, so a wrong app clock cannot
   * change when a code ends or when a limit has room.
   */
  begin(parent: string, hash: string, policy: DeleteCodePolicy): Promise<DeleteCodeBegin>;
  /** The hash of the live code, by the database's clock; null when none is live. */
  read(parent: string): Promise<string | null>;
  /** Ends the code when it is still this hash and still live by the database's clock, read after the row lock. True for one caller only. */
  spend(parent: string, hash: string): Promise<boolean>;
}

export type DeleteCodeResult =
  /** `unsure`: the provider gave no clear answer, so the email may or may not have gone. */
  | { ok: true; sentTo: string; unsure: boolean }
  | { ok: false; error: "no_confirmed_email" | "protected" | "busy" | "plan_start" | "not_found" | "unavailable" | "email_failed" }
  | { ok: false; error: "too_many" | "locked"; retryAt: number };

export interface DeleteCodeSeams {
  /** A child delete shares the code store and limits, but its proof cannot authorize any other delete. */
  action?: { child: string };
  codes: DeleteCodeStore;
  store: Pick<FamilyDeleteStore, "check">;
  send(message: EmailMessage): Promise<SendResult>;
  configProblem(): string | null;
  newCode?: () => string;
  policy?: DeleteCodePolicy;
}

const randomCode = () => String(randomInt(0, 10 ** DELETE_CODE_LENGTH)).padStart(DELETE_CODE_LENGTH, "0");

/** What the hash covers. A stored hash is worth nothing for another parent, another address or another action. */
const bound = (parent: string, email: string, code: string, action?: { child: string }) => [action ? `child_delete:${action.child.toLowerCase()}` : "family_delete", parent.toLowerCase(), email.trim().toLowerCase(), code].join("\n");

/**
 * Makes a new code and emails it. `account` is what the Auth server says about this session, never the request. Stops before
 * any write when no email can go, or when the delete would refuse anyway, so that the parent gets no useless code.
 */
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
    // No one has this code, so take it back. The send stays counted. If this fails, the code ends by itself.
    await codes.spend(parent, hash).catch(() => false);
    console.error("[family-delete] code email refused");
    return { ok: false, error: "email_failed" };
  }
  return { ok: true, sentTo: account.email, unsure: sent.status === "unknown" };
}

/**
 * The check of a code for this session's parent and address. Spends the code when it is right, once, across requests sent
 * together. It has no clock: the database decides when a code has ended, so time lost in a slow read or hash cannot pass one.
 */
export function codeProof(codes: Pick<DeleteCodeStore, "read" | "spend">, parent: string, email: string, action?: { child: string }): ProveCode {
  return async (code) => {
    const hash = await codes.read(parent);
    if (!hash) return "ended";
    if (!(await matches(bound(parent, email, code, action), hash))) return "wrong";
    return (await codes.spend(parent, hash)) ? "ok" : "ended";
  };
}

/** The email. It names no child and has no link: the code is typed on the page the parent already has open. */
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
