export const REPLY_LIMIT_MS = 8_000;

export interface Span { from: number; to: number }
export interface ChildTurn extends Span { needsReply: boolean; waitFrom?: number }
export interface HeardLine extends Span { kind: "help" | "filler"; clipped: boolean }

export interface ReplyCheck {
  reply: "helped" | "missed" | "held" | "unclear" | "not_due";
  earlyMs: number | null;
  firstSoundMs: number | null;
  helpMs: number | null;
  heldMs: number;
}

export function checkReplies(turns: readonly ChildTurn[], heard: readonly HeardLine[], holds: readonly Span[], until: number): ReplyCheck[] {
  const lines = [...heard].sort((a, b) => a.from - b.from);
  return turns.map((turn, i) => {
    const end = Math.min(turns[i + 1]?.from ?? until, until);
    const own = lines.filter((x) => x.from >= turn.from && x.from < end);
    const early = own.find((x) => x.from < turn.to && !(x.kind === "filler" && x.from >= (turn.waitFrom ?? Infinity)));
    const after = own.filter((x) => x.from >= turn.to);
    const help = after.find((x) => x.kind === "help" && !x.clipped);
    const waited = Math.max(0, (help?.from ?? end) - turn.to);
    const heldMs = holds.reduce((ms, x) => ms + Math.max(0, Math.min(x.to, turn.to + waited) - Math.max(x.from, turn.to)), 0);
    const partly = own.some((x) => x.kind === "help" && x.to > turn.to);
    const reply = !turn.needsReply || turn.to >= until ? "not_due"
      : help ? "helped"
      : partly ? "unclear"
      : waited - heldMs >= REPLY_LIMIT_MS ? "missed"
      : holds.some((x) => x.from < end && x.to >= end) ? "held"
      : "unclear";
    return {
      reply, heldMs,
      earlyMs: early ? Math.min(turn.to, until) - early.from : null,
      firstSoundMs: after.length ? after[0].from - turn.to : null,
      helpMs: help ? help.from - turn.to : null,
    };
  });
}
