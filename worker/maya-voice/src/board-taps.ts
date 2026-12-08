// #1152: the child points to a board object in a voice call. VoiceCallRun (./agent.ts) owns one BoardTaps and answers
// the select RPC through it. Like the exchange, a tap is admitted alone; a stale tap's reply waits until Maya is quiet.
import { voice } from "@livekit/agents";
import type { VoiceCall, VoiceTurn } from "@/lib/maya-call";
import type { SelectionTarget } from "@/lib/maya/board-selection";
import { selectionSeen } from "@/lib/maya/session";
import type { BoardSpeech } from "@/lib/board-speech";

/** What a tap captures of the run when it is admitted, to tell later whether its reply is still current. */
export interface TapMarks { generation: number; replies: number; words: number }

/** The run's side of a tap. */
export interface TapHost {
  readonly call: VoiceCall;
  readonly session: voice.AgentSession;
  board(): BoardSpeech | undefined;
  /** The child is here and the call is not finishing. */
  open(): boolean;
  /** An exchange or a tap is being admitted, or the exchange's board is being shown. */
  busy(): boolean;
  marks(): TapMarks;
  speech(): voice.SpeechHandle | null;
  /** Holds the admission until `release`; returns `release`. */
  admit(): () => void;
  /** Captures what Maya says or draws now, and returns the stop for it. */
  promptStop(): () => void;
  sayFirst(turns: VoiceTurn[], current: () => boolean): Promise<boolean | void>;
  notify(): void;
}

export class BoardTaps {
  /** sayFirst calls in progress, and stale-tap replies waiting for them to end. */
  private saying = 0;
  private quietWaiters: (() => void)[] = [];

  constructor(private readonly host: TapHost) {}

  /** Runs one sayFirst, counted for `whenQuiet`. */
  async counted<T>(work: () => Promise<T>): Promise<T> {
    this.saying++;
    try { return await work(); }
    finally {
      this.saying--;
      if (this.saying === 0) for (const resolve of this.quietWaiters.splice(0)) resolve();
    }
  }

  /**
   * The child pointed to a board object. Like the exchange, the tap is admitted alone: it stops what Maya had left to say
   * or draw, then Maya answers in code's checked words. A tap already answered is "done".
   */
  async select(target: SelectionTarget): Promise<"accepted" | "busy" | "done" | "stale"> {
    const host = this.host;
    const call = host.call;
    if (!host.open() || call.lost || !call.select) return "stale";
    // A retry can be acknowledged once the first request has finished saving.
    if (host.busy()) return "busy";
    if (selectionSeen(call.session, target.selectionId)) return "done";
    const marks = host.marks();
    const stopPrompt = host.promptStop();
    const release = host.admit();
    try {
      // The screen may have drawn the object a moment ago: read its acknowledgement before the call checks the tap.
      const board = host.board();
      if (board && !call.boardSnapshot.events.some((e) => e.kind === "batch" && e.batchId === target.batchId)) {
        await board.settled();
      }
      if (!host.open() || marks.generation !== host.marks().generation) return "stale";
      let stops = false;
      const turn = await call.select(target, (stopsSpeech) => {
        stops = stopsSpeech;
        // A stale tap leaves Maya's current words and drawing alone.
        if (stopsSpeech) stopPrompt();
      });
      if (!turn) return !call.lost && selectionSeen(call.session, target.selectionId) ? "done" : "stale";
      // Maya already asked the child to point again: a repeated stale tap adds nothing.
      if (!turn.say.length && !turn.ended) return "done";
      release();
      if (marks.generation === host.marks().generation && host.open()) {
        const current = () => {
          const now = host.marks();
          return now.generation === marks.generation && host.open() && (turn.ended || (!call.session.safety.flagged &&
            now.replies === marks.replies && now.words === marks.words && host.session.userState !== "speaking"));
        };
        const reply = [{ ...turn, boardCues: [] }];
        if (!stops && !turn.ended) {
          // A stale tap: Maya finishes what she is saying, then asks the child to point again, unless something newer
          // was said in between.
          const text = turn.say.join(" ");
          const stillLast = () => current() && call.session.turns.findLast((t) => t.speaker === "maya")?.text === text;
          void this.whenQuiet().then(async () => { if (!(await host.sayFirst(reply, stillLast))) host.notify(); }).catch(() => {});
          return "accepted";
        }
        if (!(await host.sayFirst(reply, current))) host.notify();
      }
      return "accepted";
    } finally {
      release();
    }
  }

  /** Resolves once Maya has no speech playing or being prepared, and no reply is being worked out. */
  private async whenQuiet() {
    const { call, session } = this.host;
    for (let round = 0; round < 100; round++) {
      if (!this.host.open()) return;
      const speech = this.host.speech();
      if (speech && !speech.done()) { await speech.waitForPlayout().catch(() => {}); continue; }
      if (this.saying > 0) { await new Promise<void>((resolve) => this.quietWaiters.push(resolve)); continue; }
      if (call.working) { await call.settled(); continue; }
      if (session.agentState === "speaking" || session.agentState === "thinking") {
        await new Promise<void>((resolve) => session.once(voice.AgentSessionEventTypes.AgentStateChanged, () => resolve()));
        continue;
      }
      return;
    }
  }
}
