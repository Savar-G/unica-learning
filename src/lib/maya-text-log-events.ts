// The text adapter's log (split out of src/lib/maya-text-log.ts, which re-exports it): where a call starts, and each
// event its fold replays.
import type { Assistance } from "@/lib/maya/session";
import type { ExchangeProposal } from "@/lib/maya/checked-exchange";
import type { SelectionProposal } from "@/lib/maya/board-selection";
import type { BoardFate, MathReview, Session, SessionEvent, TalkReview } from "@/lib/maya";
import type { TraceBoardBatch, TraceError, TraceObligation, TraceTurn } from "@/lib/maya-trace";
import type { StreamedBoard } from "@/lib/maya-text-log";

export interface TextLogInitial {
  session: Session;
  endedAt: number | null;
  turns: TraceTurn[];
  board: TraceBoardBatch[];
  approved?: string[];
  obligations?: TraceObligation[];
  childState?: "listening" | "child_speaking";
  problems?: string[];
}
export type TextLogEvent =
  | { kind: "input"; at: number; event: SessionEvent; error?: TraceError }
  /** `filler`: the voice worker's thinking phrase (an acknowledgement id) said when this repair started; absent otherwise. */
  /**
   * `continuation` (2026-11-15, voice fallbacks): a tutor repair that started after streamed sentences and continues them
   * (continuedSay). Fixed when the repair starts: sentences a plain repair streams itself never make it one.
   */
  | { kind: "request"; at: number; requestId: number; source: "model" | "repair"; filler?: string; continuation?: true }
  | { kind: "response"; at: number; requestId: number; proposal?: unknown; error?: TraceError; ms: number; fenced?: true; sent?: string[]; firstSayMs?: number; gateDisagrees?: true; priority?: Record<string, unknown> }
  /**
   * Legacy #1107 accepted progress. New writers use pending and confirmed events instead.
   * Existing words, help and drawings retain their accepted meaning when these records are replayed.
   */
  | { kind: "part"; at: number; requestId: number; sentence: string; board?: StreamedBoard }
  /** Pending is never accepted progress. Confirmation means server dispatch, not child receipt. */
  | { kind: "part_pending"; at: number; requestId: number; sentence: string; board?: StreamedBoard }
  | { kind: "part_confirmed"; at: number; requestId: number }
  | { kind: "part_discarded"; at: number; requestId: number }
  | { kind: "stream_interrupted"; at: number; requestId: number; detail: string }
  /** A binding stream hold. Recovery must settle this admitted turn, even if no sentence went out. */
  | { kind: "stream_hold"; at: number; requestId: number; priority?: Record<string, unknown> }
  /** `mathReviews`: two-layer true math (2026-11-15); absent in an event written before the math-truth review existed. */
  /**
   * `drawMode` (B2): "derive" on a proposal stepped live since B2 derives drawings from Maya's sentences. A saved event
   * without it is replayed exactly as it was stepped (no derived drawing), so a restored call keeps its batches and ids.
   */
  | { kind: "review"; at: number; requestId: number; reviews: TalkReview[]; mathReviews?: MathReview[]; unusedMath?: MathReview[]; reviewMs?: number; drawMode?: "derive" }
  | { kind: "fallback"; at: number; proposal: unknown; drawMode?: "derive" }
  | { kind: "checked_exchange"; at: number; proposal: ExchangeProposal }
  /** #1152: code's checked reply to the child pointing at a board object. */
  | { kind: "board_selection"; at: number; proposal: SelectionProposal }
  | { kind: "board_selection_repeat"; at: number; proposal: SelectionProposal }
  | { kind: "recover"; at: number }
  | { kind: "cancelled"; at: number }
  | { kind: "delivered"; at: number }
  | { kind: "exchange_playback"; at: number; turnId: string; playback: "finished" | "interrupted" }
  | { kind: "exchange_presented"; at: number; batchId: string }
  /** B1: what the child's screen did with board batches Maya sent (boardFates), by transaction id. */
  | { kind: "fates"; at: number; fates: { batchId: string; fate: BoardFate }[] }
  /**
   * Final check 12 (2026-11-15): the help a sentence gave, written the moment it was emitted to the child (the help
   * ledger). Cancellation, a deadline, a hang-up, a replacement turn and an error never take it back.
   */
  | { kind: "help"; at: number; assistance: Assistance };
