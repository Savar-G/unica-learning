import "server-only";
import type { EmailMessage, MailTransport, SendResult } from "@/lib/email-delivery";
import { admitted, NOT_ADMITTED } from "@/lib/email-admit";
import { FOUNDERS_SENDER_NAME } from "@/lib/contact";

const ENDPOINT = "https://api.resend.com/emails";
export const TIME_LIMIT_MS = 15_000;

export function resendConfigProblem(): string | null {
  if (!process.env.RESEND_API_KEY) return "RESEND_API_KEY is not set";
  if (!process.env.EMAIL_FROM) return "EMAIL_FROM is not set";
  return null;
}

export function resendSender(): string | null {
  return process.env.EMAIL_FROM || null;
}

export function resendFrom(message: Pick<EmailMessage, "sender">): string | null {
  const from = resendSender();
  if (!from || message.sender.to !== "parent" || message.sender.from !== "founders" && message.sender.from !== "results-founders") return from;
  const address = from.match(/<([^>]+)>/)?.[1] ?? from.trim();
  return message.sender.from === "results-founders" ? `"Cedric and Savar, co-founders of Unica Learning" <${address}>` : `${FOUNDERS_SENDER_NAME} <${address}>`;
}

const refusal = (status: number) => status >= 400 && status < 500 && status !== 408;
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function resendTransport({ fetch: request = (input, init) => fetch(input, init) }: { fetch?: typeof fetch } = {}): MailTransport {
  return {
    async send(message, options): Promise<SendResult> {
      if (options?.signal?.aborted || options?.mayStart?.() === false) return { status: "refused", error: "The send did not start: the time ran out" };
      if (!(await admitted(options))) return NOT_ADMITTED;
      const key = process.env.RESEND_API_KEY;
      if (!key) return { status: "refused", error: "RESEND_API_KEY is not set" };
      const from = resendFrom(message);
      if (!from) return { status: "refused", error: "EMAIL_FROM is not set" };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), TIME_LIMIT_MS);
      try {
        const res = await request(ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
          },
          body: JSON.stringify({
            from,
            to: [message.to],
            subject: message.subject,
            text: message.text,
            html: message.html,
            reply_to: message.replyTo,
            headers: message.headers,
            ...(message.attachments?.length ? {
              attachments: message.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64"), content_type: a.contentType })),
            } : {}),
          }),
          signal: options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
        });
        if (res.ok) {
          const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
          return { status: "sent", emailId: typeof id === "string" && id ? id : "sent" };
        }
        const error = `Resend answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`;
        return refusal(res.status) ? { status: "refused", error } : { status: "unknown", error };
      } catch (e) {
        return { status: "unknown", error: `Resend delivery is unknown: ${reason(e)}. Check delivery before sending again.` };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
