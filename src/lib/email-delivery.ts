import "server-only";
import { admitted, NOT_ADMITTED } from "@/lib/email-admit";
import { resendConfigProblem, resendFrom, resendTransport } from "@/lib/email-resend";
import type { SendTag } from "@/lib/email-send-kinds";
import { sendRow, supabaseSendRecorder, type SendRecorder } from "@/lib/email-sends";

export type Sender = { to: "parent"; from?: "founders" | "results-founders" } | { to: "savar" };

export interface EmailMessage {
  sender: Sender;
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
  idempotencyKey?: string;
  log?: SendTag;
}

export interface EmailAttachment {
  filename: string;
  contentType: "application/pdf";
  content: Uint8Array;
}

export type SendResult =
  | { status: "sent"; emailId: string }
  | { status: "refused"; error: string }
  | { status: "unknown"; error: string };

export interface SendOptions {
  signal?: AbortSignal;
  mayStart?(): boolean;
  admit?(): Promise<boolean>;
}

export interface MailTransport {
  send(message: EmailMessage, options?: SendOptions): Promise<SendResult>;
}

const OUT_OF_TIME: SendResult = { status: "refused", error: "The send did not start: the time ran out" };

function waited(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const stop = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(true); }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

export function pacedTransport(transport: MailTransport, gapMs: number): MailTransport {
  let lastStart = -Infinity;
  let queue: Promise<void> = Promise.resolve();
  return {
    send(message, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.resolve(OUT_OF_TIME);
      return new Promise<SendResult>((resolve, reject) => {
        const stop = () => resolve(OUT_OF_TIME);
        signal?.addEventListener("abort", stop, { once: true });
        queue = queue.then(async () => {
          for (let left = lastStart + gapMs - performance.now(); left > 0; left = lastStart + gapMs - performance.now()) {
            if (!await waited(left, signal)) return;
          }
          if (signal?.aborted) return;
          signal?.removeEventListener("abort", stop);
          if (options?.mayStart && !options.mayStart()) return resolve(OUT_OF_TIME);
          if (!(await admitted(options))) return resolve(NOT_ADMITTED);
          lastStart = performance.now();
          const inner = options ? { ...options, admit: undefined } : options;
          try { resolve(await transport.send(message, inner)); } catch (e) { reject(e); }
        });
      });
    },
  };
}

export interface SendLedger<K, H> {
  claim(key: K, fields: Record<string, string>): Promise<H | null>;
  sent(handle: H, emailId: string): Promise<void>;
  refused(handle: H, error: string): Promise<void>;
  unknown(handle: H, error: string): Promise<void>;
  keepCopy?(handle: H, key: K, copy: EmailCopy): Promise<void>;
}

export interface ReleasableLedger<K, H> extends SendLedger<K, H> {
  release(handle: H, key: K): Promise<boolean>;
}

export interface EmailCopy {
  from: string | null;
  message: EmailMessage;
  outcome: SendResult["status"];
  emailId: string | null;
}

export type DeliveryOutcome = SendResult | { status: "busy" };

export type TimedDeliveryOutcome = DeliveryOutcome | { status: "not_sent"; released: boolean };

export async function sendEmailOnce<K, H>(
  ledger: SendLedger<K, H>,
  key: K,
  message: EmailMessage,
  { transport = resendTransport(), claimFields = {}, admit }: { transport?: MailTransport; claimFields?: Record<string, string>; admit?: () => Promise<boolean> } = {},
): Promise<DeliveryOutcome> {
  const handle = await ledger.claim(key, claimFields);
  if (handle === null) return { status: "busy" };
  return recordOutcome(ledger, handle, key, message, await sendThrough(transport, message, admit ? { admit } : undefined));
}

export async function sendEmailOnceInTime<K, H>(
  ledger: ReleasableLedger<K, H>,
  key: K,
  message: EmailMessage,
  { transport = resendTransport(), claimFields = {}, inTime }: { transport?: MailTransport; claimFields?: Record<string, string>; inTime(): boolean },
): Promise<TimedDeliveryOutcome> {
  const handle = await ledger.claim(key, claimFields);
  if (handle === null) return { status: "busy" };
  let late = !inTime();
  if (!late) {
    const mayStart = () => { late = !inTime(); return !late; };
    const result = await sendThrough(transport, message, { mayStart });
    if (!late) return recordOutcome(ledger, handle, key, message, result);
  }
  try {
    return { status: "not_sent", released: await ledger.release(handle, key) };
  } catch (e) {
    console.error("[email] release failed; the claim stays held", e instanceof Error ? e.message : e);
    return { status: "not_sent", released: false };
  }
}

async function recordOutcome<K, H>(ledger: SendLedger<K, H>, handle: H, key: K, message: EmailMessage, result: SendResult): Promise<SendResult> {
  try {
    if (result.status === "sent") await ledger.sent(handle, result.emailId);
    else if (result.status === "refused") await ledger.refused(handle, result.error);
    else await ledger.unknown(handle, result.error);
  } catch (e) {
    console.error("[email] ledger write failed; the claim stays held", result.status, e instanceof Error ? e.message : e);
  }
  if (ledger.keepCopy) {
    try {
      await ledger.keepCopy(handle, key, { from: resendFrom(message), message, outcome: result.status, emailId: result.status === "sent" ? result.emailId : null });
    } catch (e) {
      console.error("[email] copy not kept", result.status, e instanceof Error ? e.message : e);
    }
  }
  await logAttempt(message, result);
  return result;
}

export async function sendEmail(message: EmailMessage, { transport = resendTransport(), options }: { transport?: MailTransport; options?: SendOptions } = {}): Promise<SendResult> {
  const result = await sendThrough(transport, message, options);
  await logAttempt(message, result);
  return result;
}

let recorder: SendRecorder = supabaseSendRecorder;

export function recordSendsWith(next: SendRecorder): () => void {
  recorder = next;
  return () => { recorder = supabaseSendRecorder; };
}

async function logAttempt(message: EmailMessage, result: SendResult): Promise<void> {
  if (!message.log) return;
  try {
    await recorder(sendRow(message.log, message, {
      outcome: result.status, emailId: result.status === "sent" ? result.emailId : null, error: result.status === "sent" ? null : result.error, from: resendFrom(message),
    }));
  } catch (e) {
    console.error("[email] send log row not written", message.log.kind, e instanceof Error ? e.message : e);
  }
}

export const emailConfigProblem = (): string | null => resendConfigProblem();

async function sendThrough(transport: MailTransport, tagged: EmailMessage, options?: SendOptions): Promise<SendResult> {
  let message = tagged;
  if (tagged.log) {
    message = { ...tagged };
    delete message.log;
  }
  try {
    return await (options ? transport.send(message, options) : transport.send(message));
  } catch (e) {
    return { status: "unknown", error: `Email delivery is unknown: ${e instanceof Error ? e.message : String(e)}. Check delivery before sending again.` };
  }
}
