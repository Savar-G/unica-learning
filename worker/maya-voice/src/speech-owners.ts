// Who owns each speech VoiceCallRun (./agent.ts) asks the session for: the turn and kind the telemetry keeps it under
// (./telemetry.ts), and the speeches each open turn asked for by name, for its `replyDone` (#1139).
import type { ReadableStream } from "node:stream/web";
import type { voice } from "@livekit/agents";
import type { UtteranceKind, UtteranceOwner } from "./telemetry";
import type { TurnPace } from "./call-run-state";

export class SpeechOwners {
  /** The next speech this run asks the session for, and who owns it (one-shot, like `ungatedNext`). */
  private nextUtterance: { turnId: string | null; kind: UtteranceKind; handle: voice.SpeechHandle | null } | null = null;
  /** #1139: the speeches each open turn asked for by name (its phrase, its early sentences, its rest), for `replyDone`. */
  private turnSpeeches = new Map<string, voice.SpeechHandle[]>();

  constructor(
    private readonly session: voice.AgentSession,
    /** The run reports each reply's end (`replyDone`): only then are a turn's speeches kept. */
    private readonly tracksReplies: () => boolean,
    /** The run's current child turn. */
    private readonly pace: () => TurnPace | null,
  ) {}

  own(turnId: string | null, speech: voice.SpeechHandle) {
    const pace = this.pace();
    // Only the open turn owns new speech: a closed turn's report is already on its way, and its entry is gone.
    if (turnId === null || !this.tracksReplies() || pace?.turnId !== turnId || pace.closed) return;
    this.turnSpeeches.set(turnId, [...(this.turnSpeeches.get(turnId) ?? []), speech]);
  }

  /** The speeches a turn asked for by name. Its entry is gone after. */
  take(turnId: string): voice.SpeechHandle[] {
    const own = this.turnSpeeches.get(turnId) ?? [];
    this.turnSpeeches.delete(turnId);
    return own;
  }

  /** `session.say` with the speech's owner named for the telemetry. The speech and its words are the session's, unchanged. */
  say(text: string | ReadableStream<string>, options: { addToChatCtx: boolean }, owner: { turnId: string | null; kind: UtteranceKind }): voice.SpeechHandle {
    const claim = { ...owner, handle: null as voice.SpeechHandle | null };
    this.nextUtterance = claim;
    const speech = this.session.say(text, options);
    claim.handle = speech;
    this.own(owner.turnId, speech);
    return speech;
  }

  /**
   * Who owns the speech whose voice stream starts now. A named speech first (unless it was cut before its voice started:
   * its claim is then stale); else the current reply's own stream, which carries the acknowledgement when one was written
   * into it and the answer otherwise (a reply never carries both: the answer then has a speech of its own); else nobody.
   */
  owner(): UtteranceOwner {
    const claim = this.nextUtterance;
    this.nextUtterance = null;
    if (claim && !claim.handle?.interrupted) return { turnId: claim.turnId, kind: claim.kind, cancelled: () => !!claim.handle?.interrupted };
    const pace = this.pace();
    // Closing the text stream does not close its speech. Keep the captured owner until synthesis starts.
    if (pace && !pace.handle?.interrupted) return { turnId: pace.turnId, kind: () => (pace.ackWritten ? "ack" : "answer"), cancelled: () => !!pace.handle?.interrupted };
    return { turnId: null, kind: "other" };
  }
}
