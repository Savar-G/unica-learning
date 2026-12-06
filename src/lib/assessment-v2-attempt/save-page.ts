// The browser side of the emailed save link (UNI-345, docs/assessment-v2-claim.md "The link"). The link is
// /start/save#t=<token>: the token rides in the fragment, which a browser never sends to a server, so no request URL,
// redirect or log line ever holds it. The page reads it here and posts it in a JSON body: once to read what the link
// will save (readSaveLink), and once when the parent presses the button (pressSaveLink). This module also holds the page's
// states and words, and the parent's name rule, which counts characters as Postgres does. No server imports.
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { FAMILY_ACCOUNT_ONLY } from "./claim-copy";
import { MAX_CHILDREN } from "@/lib/account";
import { REQUEST_LIMIT_MS, reportPathOf } from "./test-client";

export const PARENT_NAME_MIN = 2;
export const PARENT_NAME_MAX = 120;

/** Characters as Postgres's char_length counts them: Unicode code points, not JavaScript's UTF-16 units. */
export const codePointLength = (value: string): number => [...value].length;

/** The parent's name for a new account (parents.name, 2 to 120 characters), trimmed, or null when it cannot be one. */
export function parentNameOf(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  const length = codePointLength(name);
  return length >= PARENT_NAME_MIN && length <= PARENT_NAME_MAX && !name.includes("\0") ? name : null;
}

/** Why the page shows what it shows after a refused press. */
export type LinkPageError =
  | "unknown" | "used" | "link_expired" | "name_required" | "busy" | "unavailable" | "too_many_children" | "email_mismatch"
  | "failed" | "signin_failed" | "sign_in_required" | "family_only";
export const LINK_PAGE_ERRORS: readonly LinkPageError[] = [
  "unknown", "used", "link_expired", "name_required", "busy", "unavailable", "too_many_children", "email_mismatch", "failed", "signin_failed", "sign_in_required", "family_only",
];

/** Who is signed in on this device, as a used link's page needs it: the account that holds the report, another, or none. */
export type SignedInHere = "owner" | "other" | "none";

export type ClaimLinkPage =
  | { kind: "open"; firstName: string; otherSignedIn: boolean }
  | { kind: "used"; attemptId: string; signedIn: SignedInHere }
  | { kind: "sign_in_required"; signedIn: SignedInHere }
  | { kind: "link_expired" | "family_only" | "unavailable" }
  | { kind: "unknown" };

/** The token in the page's fragment (`#t=<token>`), or null. */
export function saveLinkTokenOf(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("t");
  return token && token.length > 0 ? token : null;
}

/** The next step a page state offers: a link, signing the other account out first, or none (the form is the step). */
export type LinkPageAction =
  | { kind: "link"; href: string; label: string }
  | { kind: "sign_out"; then: string; label: string };

export interface LinkPageCopy {
  title: string;
  lead: string;
  /** A notice above the form or the action. */
  alert: string | null;
  /** The save form (the name field when the page asks for it, and the button). */
  form: boolean;
  action: LinkPageAction | null;
}

const NEW_TEST: LinkPageAction = { kind: "link", href: "/start/test", label: "Start a new test" };
const WRITE_TO_US: LinkPageAction = { kind: "link", href: SUPPORT_HREF, label: "Write to us" };
const signInTo = (path: string) => `/sign-in?next=${encodeURIComponent(path)}`;

/** What a refused press says above the button while the link still works. */
const OPEN_ALERT: Partial<Record<LinkPageError, string>> = {
  name_required: `Enter your first name. It needs at least ${PARENT_NAME_MIN} letters.`,
  busy: "We could not save the report right now. Try again.",
  too_many_children: `Your account has the most children it can hold (${MAX_CHILDREN}).`,
  email_mismatch: "This link belongs to another email address. Open the newest email we sent.",
  failed: "Something went wrong on our side, and the report is not saved yet. Press the button to try again.",
};

/**
 * The page's words and its one next step, for a state and the refusal of the last press (if any). Every state leads
 * somewhere that works: the save form, the report, sign-in (after signing another account out), a new test, or us.
 */
export function linkPageCopy(page: ClaimLinkPage, error: LinkPageError | null): LinkPageCopy {
  if (page.kind === "family_only" || error === "family_only") {
    return { title: "This report needs a family account", lead: FAMILY_ACCOUNT_ONLY, alert: null, form: false, action: null };
  }
  if (page.kind === "unavailable" || error === "unavailable") {
    return {
      title: "We could not save the report", form: false, action: WRITE_TO_US, alert: null,
      lead: `If you need help saving the report, write to us at ${SUPPORT_EMAIL}.`,
    };
  }
  if (page.kind === "sign_in_required" || error === "sign_in_required") {
    const signedIn = page.kind === "sign_in_required" ? page.signedIn : "none";
    const goBack = "Finish setting up your account if asked. Then go back to the test screen, reload it, and save the report.";
    return {
      title: "You already have an account", form: false, alert: null,
      lead: signedIn === "owner" ? `Use the device where your child took the test. ${goBack}`
        : `On the device where your child took the test, sign in with a code sent to the email address this report went to. ${goBack}`,
      action: signedIn === "owner" ? null : signedIn === "other"
        ? { kind: "sign_out", then: "/sign-in", label: "Sign out and sign in" }
        : { kind: "link", href: "/sign-in", label: "Sign in" },
    };
  }
  if (page.kind === "open") {
    const name = page.firstName;
    const lead = `This saves ${name}'s placement report and signs you in. We make your account with the email address the report went to.`;
    const problem = (error && OPEN_ALERT[error]) ?? (page.otherSignedIn ? "Another account is signed in on this device. This link signs it out." : null);
    return { title: `Save ${name}'s report`, lead, alert: problem, form: true, action: null };
  }
  if (page.kind === "used") {
    const report = reportPathOf(page.attemptId);
    if (page.signedIn === "owner") return { title: "Already saved.", lead: "This report is saved to your account.", alert: null, form: false, action: { kind: "link", href: report, label: "Open the report" } };
    if (page.signedIn === "other") {
      // Signing in while another account is signed in here would only open that account again, where the report is not.
      return {
        title: "Already saved.", alert: null, form: false,
        lead: "This report is saved to another account than the one signed in on this device. Sign out, then sign in with the email address the report went to.",
        action: { kind: "sign_out", then: signInTo(report), label: "Sign out and sign in" },
      };
    }
    const lead = error === "signin_failed"
      ? "The report is saved to your account. We could not sign you in on this device. Sign in to see it."
      : "This report is saved to an account. Sign in to see it.";
    return { title: "Already saved.", lead, alert: null, form: false, action: { kind: "link", href: signInTo(report), label: "Sign in" } };
  }
  if (page.kind === "link_expired") {
    return { title: "This link has expired.", lead: "We delete a test that is not saved 7 days after it starts. Your child can take a new test.", alert: null, form: false, action: NEW_TEST };
  }
  return {
    title: "This link does not work.", alert: null, form: false, action: NEW_TEST,
    lead: "Check that you opened the full link from the newest email we sent. A test that is not saved is deleted 7 days after it starts; your child can then take a new test.",
  };
}

/** A post's answer: the body, or none (a network failure, a time limit, or an answer that is not ours). */
async function postJson<T>(url: string, body: unknown): Promise<T | null> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REQUEST_LIMIT_MS);
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: limit.signal, body: JSON.stringify(body) });
    const data: unknown = await res.json().catch(() => null);
    return res.ok && data && typeof data === "object" ? (data as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const SAVE_LINK_READ_URL = "/api/assessment-v2/claim-link/read";
export const SAVE_LINK_USE_URL = "/api/assessment-v2/claim-link/use";

/** What the link will save, read with the token in the body. Opening the page this way changes nothing. */
export const readSaveLink = (token: string) => postJson<{ page: ClaimLinkPage }>(SAVE_LINK_READ_URL, { t: token });

export type SaveLinkUse = { status: "opened"; path: string } | { status: "refused"; error: LinkPageError };

/** The button: saves the report and signs this device in. Never sent again by itself. */
export const pressSaveLink = (token: string, name: string | null) =>
  postJson<SaveLinkUse>(SAVE_LINK_USE_URL, name === null ? { t: token } : { t: token, name });
