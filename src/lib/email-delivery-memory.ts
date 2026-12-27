import type { EmailCopy, EmailMessage, MailTransport, SendLedger } from "@/lib/email-delivery";
import { admitted, NOT_ADMITTED } from "@/lib/email-admit";

const tick = () => new Promise((r) => setTimeout(r, 0));
const unknownError = (why: string) => `Resend delivery is unknown: ${why}. Check delivery before sending again.`;

export type MemoryAnswer = "deliver" | "refuse" | "no_answer" | "lose_answer";

export function memoryTransport() {
  const delivered: (EmailMessage & { emailId: string })[] = [];
  const answers: MemoryAnswer[] = [];
  const transport: MailTransport = {
    async send(message, options) {
      await tick();
      if (!(await admitted(options))) return NOT_ADMITTED;
      const answer = answers.shift() ?? "deliver";
      if (answer === "refuse") return { status: "refused", error: "Resend answered 422: refused in the test" };
      if (answer === "no_answer") return { status: "unknown", error: unknownError("no answer in the test") };
      const again = message.idempotencyKey === undefined ? undefined : delivered.find((x) => x.idempotencyKey === message.idempotencyKey);
      const emailId = again?.emailId ?? `email-${delivered.length + 1}`;
      if (!again) delivered.push({ ...message, emailId });
      if (answer === "lose_answer") return { status: "unknown", error: unknownError("the answer was lost in the test") };
      return { status: "sent", emailId };
    },
  };
  return {
    transport,
    delivered,
    answerNext: (...list: MemoryAnswer[]) => void answers.push(...list),
  };
}

export interface LedgerEntry {
  key: string;
  state: "claimed" | "sent" | "refused" | "unknown";
  claimedAt: number;
  claims: number;
  fields: Record<string, string>;
  emailId: string | null;
  error: string | null;
}

interface MemoryLedgerOptions<K> {
  keyOf?: (key: K) => string;
  now?: () => number;
  canTakeOver?: (held: LedgerEntry, key: K, now: number) => boolean;
}

const jsonKey = <K>(key: K) => (typeof key === "string" ? key : JSON.stringify(key));

export function memoryLedger<K>({ keyOf = jsonKey, now = Date.now, canTakeOver = () => false }: MemoryLedgerOptions<K> = {}) {
  const entries = new Map<string, LedgerEntry>();
  const copies = new Map<string, EmailCopy>();
  const copy = (e: LedgerEntry): LedgerEntry => ({ ...e, fields: { ...e.fields } });
  const ledger: SendLedger<K, string> = {
    async claim(key, fields) {
      await tick();
      const id = keyOf(key);
      const held = entries.get(id);
      const at = now();
      if (held && held.state !== "refused" && (held.state === "sent" || !canTakeOver(copy(held), key, at))) return null;
      entries.set(id, {
        key: id,
        state: "claimed",
        claimedAt: at,
        claims: (held?.claims ?? 0) + 1,
        fields: { ...held?.fields, ...fields },
        emailId: null,
        error: held?.error ?? null,
      });
      return id;
    },
    async sent(id, emailId) {
      await tick();
      Object.assign(entries.get(id)!, { state: "sent", emailId, error: null });
    },
    async refused(id, error) {
      await tick();
      Object.assign(entries.get(id)!, { state: "refused", error });
    },
    async unknown(id, error) {
      await tick();
      Object.assign(entries.get(id)!, { state: "unknown", error });
    },
    async keepCopy(id, _key, kept) {
      await tick();
      copies.set(id, kept);
    },
  };
  return {
    ledger,
    entry: (key: K): LedgerEntry | undefined => {
      const e = entries.get(keyOf(key));
      return e && copy(e);
    },
    keptCopy: (key: K): EmailCopy | undefined => copies.get(keyOf(key)),
  };
}
