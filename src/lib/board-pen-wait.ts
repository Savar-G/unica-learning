// The voice worker's board sender, patient with the child's pen (UNI-392). In a voice call the child may draw on Maya's
// board: each stroke takes the pen and gives it back at once (src/lib/voice-pen.ts), and every pen move and stroke
// moves the board's revision. Maya's next batch is then refused with `stale_revision` (she planned on an older board)
// or `pen_with_child` (a stroke is under way). board-speech.ts takes any refusal but the core's ("refused") as a broken
// board, so this wrapper reads the board again and sends again, until the batch goes on or PEN_WAIT_MS has passed. A
// batch that would now cover the child's ink is refused by the core ("protected_ink"): that answer comes back as it is,
// and board-speech skips it.
//
// Maya comes first: a stroke ends itself after MAX_STROKE_MS (use-voice-ink.ts), well inside the wait, and the screen
// starts no stroke while her worker uses the board. An interruption, a cancel or a connect during the wait ends it with
// the first refusal: a plan the child talked over is never sent again under its old scope.
//
// With no child ink nothing changes: no stroke means no refusal of either kind, the first answer is the answer, and the
// board is read on speech only after the child's screen said it kept a stroke (`childInkReader`).
// Pure: the clock is a seam (`sleep`, `now`), and the sender is board-protocol.ts's own.
import type { BoardSender, BoardSnapshot, SendResult } from "@/lib/board-protocol";

/** How often the sender looks again while the child holds the pen (ms). */
export const PEN_STEP_MS = 150;
/** The longest a batch waits for the child's pen (ms): above the longest stroke (MAX_STROKE_MS, 2000). */
export const PEN_WAIT_MS = 4000;
/** The most sends of one batch: a bound beside the clock's, so the loop always ends. */
const MAX_TRIES = 40;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const waits = (r: SendResult) => !r.ok && (r.code === "pen_with_child" || r.code === "stale_revision");

/**
 * The sender, with `send` patient with the child's pen: on `pen_with_child` it reads the board every `stepMs` until the
 * pen is Maya's again, then sends again; on `stale_revision` it reads the board and sends again; on and on until the
 * batch goes on, another answer comes, or `limitMs` has passed (then the last refusal comes back). `interrupt`, `cancel`
 * and `connect` end a wait under way: it answers with its first refusal and sends nothing more.
 */
export function penPatientSender(sender: BoardSender, options: { sleep?: (ms: number) => Promise<void>; now?: () => number; stepMs?: number; limitMs?: number } = {}): BoardSender {
  const sleep = options.sleep ?? delay;
  const now = options.now ?? Date.now;
  const step = options.stepMs ?? PEN_STEP_MS;
  const limit = options.limitMs ?? PEN_WAIT_MS;
  /** Moves on every interrupt, cancel and connect: a wait from before it stops. */
  let generation = 0;
  const send: BoardSender["send"] = async (batch, opts) => {
    const mine = generation;
    const first = await sender.send(batch, opts);
    const until = now() + limit;
    let result = first;
    for (let tries = 1; waits(result) && tries < MAX_TRIES; ) {
      if (result.ok || now() >= until) return result;
      if (result.code === "pen_with_child") await sleep(step);
      if (mine !== generation) return first;
      if (!(await sender.sync())) return result;
      if (mine !== generation) return first;
      // The child still holds the pen: wait on, with no send.
      if (result.code === "pen_with_child" && sender.pen() === "child") continue;
      result = await sender.send(batch, opts);
      tries++;
    }
    return result;
  };
  return {
    ...sender,
    send,
    interrupt: (scope, opts) => { generation++; return sender.interrupt(scope, opts); },
    cancel: (scope) => { generation++; return sender.cancel(scope); },
    connect: () => { generation++; return sender.connect(); },
  };
}

/**
 * Reads the board while the child talks, so the next turn's brief knows where they drew (UNI-392), only when the child's
 * screen said it kept more strokes than Maya has read (`reported`, from the INK_RPC). With no ink the child's screen says
 * nothing, so the board is never read for it. `observe` gets the board when the read brought new ink.
 */
export function childInkReader(sender: BoardSender, observe: (snapshot: BoardSnapshot) => Promise<void>) {
  const inkIn = () => sender.snapshot().events.filter((e) => e.kind === "ink").length;
  let reported = 0;
  return {
    /** The child's screen kept a stroke: the board log holds `count` strokes of the child's. */
    reported(count: number) {
      if (Number.isSafeInteger(count) && count > reported) reported = count;
    },
    /** The child started to talk. */
    async speaking(): Promise<void> {
      const before = inkIn();
      if (reported <= before || !(await sender.sync()) || inkIn() === before) return;
      await observe(sender.snapshot());
    },
  };
}
