// When Maya's voice worker next gives the session a tick, split out of src/lib/maya-voice.ts: only when the session
// can act on it (the pause policy or the time limits), never while Maya is still speaking.
import { limitsOf, PAUSES, type Session } from "@/lib/maya";

/**
 * When the worker should next give the session a tick (ms since 1970), or null when no tick can change anything. The
 * pause policy counts the child's silence from when Maya started waiting; in a voice call, Maya may still be speaking
 * then, so the silence counts from the end of her speech (`speechEndedAt`) when that is later. The time limits come at
 * their fixed times from the start. A time at or before the last tick (`lastTickAt`) is left out: that tick covered it.
 */
export function nextTickAt(
  session: Pick<Session, "outcome" | "startedAt" | "expect" | "waitingSince" | "silence" | "state" | "limits">,
  at: { speechEndedAt: number | null; lastTickAt: number | null },
): number | null {
  if (session.outcome || session.startedAt === null) return null;
  const limits = limitsOf(session);
  const times: number[] = [session.startedAt + limits.closingAtMs, session.startedAt + limits.endAtMs];
  if (session.expect === "child" && session.waitingSince !== null) {
    const quietFrom = Math.max(session.waitingSince, at.speechEndedAt ?? 0);
    if (session.silence === "none") times.push(quietFrom + (session.state === "WAIT_WRITE" ? PAUSES.writeCheckMs : PAUSES.thinkCheckMs));
    else if (session.silence === "checked") times.push(quietFrom + PAUSES.noResponseMs);
  }
  const ahead = times.filter((t) => at.lastTickAt === null || t > at.lastTickAt);
  return ahead.length ? Math.min(...ahead) : null;
}
