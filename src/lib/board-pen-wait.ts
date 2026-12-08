// The voice worker's board sender, patient with the child's pen (UNI-392). In a voice call the child may draw on Maya's
// board: each stroke takes the pen and gives it back at once (src/lib/voice-pen.ts), and every pen move and stroke
// moves the board's revision. Maya's next batch is then refused with `stale_revision` (she planned on an older board)
// or `pen_with_child` (a stroke is under way). board-speech.ts takes any refusal but the core's ("refused") as a broken
// board, so this wrapper reads the board again and sends once more before it answers. A batch that would now cover the
// child's ink is refused by the core ("protected_ink"): that answer comes back as it is, and board-speech skips it.
//
// With no child ink nothing changes: no stroke means no refusal of either kind, and the first answer is the answer.
// Pure: the clock is a seam (`sleep`), and the sender is board-protocol.ts's own.
import type { BoardSender, SendResult } from "@/lib/board-protocol";

/** How often the sender looks again while the child holds the pen (ms). */
export const PEN_STEP_MS = 150;
/** The longest a batch waits for the child's stroke to end (ms). Strokes are cut well before it (voice-pen.ts). */
export const PEN_WAIT_MS = 3000;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The sender, with `send` patient with the child's pen: on `pen_with_child` it reads the board every `stepMs` until the
 * pen is Maya's again (at most `limitMs`), then sends again; on `stale_revision` it reads the board and sends once more.
 * Any other answer, and an answer after the wait or the one retry, comes back as it is.
 */
export function penPatientSender(sender: BoardSender, options: { sleep?: (ms: number) => Promise<void>; stepMs?: number; limitMs?: number } = {}): BoardSender {
  const sleep = options.sleep ?? delay;
  const step = options.stepMs ?? PEN_STEP_MS;
  const limit = options.limitMs ?? PEN_WAIT_MS;
  const send: BoardSender["send"] = async (batch, opts) => {
    let result: SendResult = await sender.send(batch, opts);
    if (!result.ok && result.code === "pen_with_child") {
      for (let waited = 0; waited < limit && sender.pen() === "child"; waited += step) {
        await sleep(step);
        if (!(await sender.sync())) return result;
      }
      if (sender.pen() === "child") return result;
      result = await sender.send(batch, opts);
    }
    if (!result.ok && result.code === "stale_revision") {
      if (!(await sender.sync())) return result;
      result = await sender.send(batch, opts);
    }
    return result;
  };
  return { ...sender, send };
}

/**
 * Reads the board while the child talks, so the next turn's brief knows where they drew (UNI-392): `observe` gets the
 * board only when the read brought new ink of the child's. With no ink nothing is observed, so nothing is saved.
 */
export async function readChildInk(sender: BoardSender, observe: (snapshot: ReturnType<BoardSender["snapshot"]>) => Promise<void>): Promise<void> {
  const inkCount = () => sender.snapshot().events.filter((e) => e.kind === "ink").length;
  const before = inkCount();
  if (!(await sender.sync()) || inkCount() === before) return;
  await observe(sender.snapshot());
}
