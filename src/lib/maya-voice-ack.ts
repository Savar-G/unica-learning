import { workProblem } from "@/lib/maya";

export const ACK_LIMIT_MS = 2600;
export const ACK_NOT_STREAMED_MS = 0;
export const ACK_HOLD_LIMIT_MS = 3000;

export interface Acknowledgement {
  id: string;
  text: string;
}

export const ACK_PHRASES: readonly Acknowledgement[] = [
  { id: "ack.think.hmm", text: "Hmm, let me think." },
  { id: "ack.see.plain", text: "Let me see." },
  { id: "ack.moment.plain", text: "Just a moment." },
  { id: "ack.think.this", text: "Let me think about this." },
  { id: "ack.see.hmm", text: "Hmm, let me see." },
  { id: "ack.think.plain", text: "Let me think." },
  { id: "ack.moment.hmm", text: "Hmm, just a moment." },
  { id: "ack.see.here", text: "Let me see here." },
];

const SHAPE = /^(?:hmm, )?(?:let me (?:think|see)|just a moment)(?: about this| here)?\.$/i;
const VERDICT = /\b(?:yes|yeah|yep|ok|okay|good|great|nice|sure|perfect|mm|hm|mhm|you|your)\b/i;

export function acknowledgementProblem(text: string): string | null {
  const work = workProblem(text);
  if (work !== null) return work;
  const verdict = VERDICT.exec(text);
  if (verdict) return `a verdict or a word to the child: ${verdict[0]}`;
  return SHAPE.test(text) ? null : "not one of the allowed shapes";
}

export function nextAcknowledgement(callId: string, used: readonly string[]): Acknowledgement | null {
  const start = [...callId].reduce((sum, c) => sum + c.charCodeAt(0), 0) % ACK_PHRASES.length;
  for (let i = 0; i < ACK_PHRASES.length; i++) {
    const phrase = ACK_PHRASES[(start + i) % ACK_PHRASES.length];
    if (!used.includes(phrase.id)) return phrase;
  }
  return null;
}
