import { EMAIL, clip } from "@/lib/signup";

export const NAME_MAX = 120;
export const EMAIL_MAX = 200;
export const MESSAGE_MAX = 5000;
export const MIN_FILL_MS = 2000;

export interface ContactPayload {
  name: string;
  email: string;
  message: string;
  website?: string;
  elapsed?: number;
}

export type ContactField = "name" | "email" | "message";

export type ContactResult =
  | { ok: true }
  | { ok: false; error: "invalid"; fields: ContactField[] }
  | { ok: false; error: "bad_json" | "failed" | "unknown" };

export interface ContactMessage {
  name: string;
  email: string;
  message: string;
}

export function contactFieldErrors({ name, email, message }: ContactMessage): ContactField[] {
  const fields: ContactField[] = [];
  if (!name.trim()) fields.push("name");
  if (!EMAIL.test(email.trim())) fields.push("email");
  if (!message.trim()) fields.push("message");
  return fields;
}

export type ContactCheck = { kind: "bot" } | { kind: "invalid"; fields: ContactField[] } | { kind: "ok"; message: ContactMessage };

export function checkContact(body: unknown): ContactCheck {
  const b = (typeof body === "object" && body !== null ? body : {}) as Partial<Record<keyof ContactPayload, unknown>>;
  if (b.website) return { kind: "bot" };
  if (typeof b.elapsed !== "number" || !(b.elapsed >= MIN_FILL_MS)) return { kind: "bot" };
  const message = {
    name: clip(b.name, NAME_MAX).replace(/\s+/g, " "),
    email: clip(b.email, EMAIL_MAX),
    message: clip(b.message, MESSAGE_MAX),
  };
  const fields = contactFieldErrors(message);
  return fields.length ? { kind: "invalid", fields } : { kind: "ok", message };
}

export function contactEmail({ name, email, message }: ContactMessage, to: string) {
  return {
    to,
    replyTo: email,
    subject: `Contact form: ${name}`,
    text: [`From: ${name} <${email}>`, "", message, "", "Reply to this email to answer them."].join("\n"),
  };
}
