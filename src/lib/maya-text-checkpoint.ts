// A text session's checkpoint, split out of src/lib/maya-text-log.ts: the fold as plain data with its board as batches,
// and the server's board rebuilt from the batch fates.
import { applyBatch, createScene, type Batch, type Scene } from "@/lib/board";
import type { BoardFate } from "@/lib/maya";
import type { TextFold } from "@/lib/maya-text-log";

export type TextCheckpoint = Omit<TextFold, "scene" | "initialScene" | "endedAt"> & { sceneBatches: Batch[]; initialSceneBatches: Batch[] };
export function saveTextCheckpoint(s: TextFold): TextCheckpoint {
  const { scene: _scene, initialScene: _initialScene, endedAt: _endedAt, ...data } = s;
  void _scene; void _initialScene; void _endedAt;
  const committed = s.board.map((b) => ({ transactionId: b.transactionId, commands: b.commands }));
  // #1107: streamed drawings are on the board after the pending outputs; with none pending, their controls are committed.
  const streamed = (s.streamBoard ?? []).map((b) => b.batch);
  return structuredClone({ ...data, sceneBatches: [...committed, ...s.pending.flatMap((p) => p.batches), ...streamed], initialSceneBatches: [...committed, ...(s.pending.length ? [] : streamed)] });
}
/**
 * B1 and B2 (review of #1094): the server's board as the child's screen holds it, rebuilt from the batch fates: every
 * batch Maya sent, in order, except the ones the screen skipped or cancelled, then `extra` (batches still pending). One
 * undo cannot take a skipped batch off when a later shown batch builds on the board after it (per-sentence batches), so
 * the board is rebuilt, never undone. A batch that no longer fits without a skipped one is left out (fail closed). A
 * batch that does not fit while nothing was skipped means the saved board is broken: it throws.
 */
export function shownScene(board: readonly { transactionId: string; commands: readonly unknown[]; fate?: BoardFate; after?: readonly string[] }[], extra: readonly Batch[] = []): Scene {
  let scene = createScene();
  let hidden = false;
  const off = new Set<string>();
  for (const b of [...board, ...extra.map((x) => ({ ...x, fate: undefined }))]) {
    // B2: a batch that builds on one the screen did not show is off the board too.
    if (b.fate === "skipped" || b.fate === "cancelled" || b.after?.some((id) => off.has(id))) { hidden = true; off.add(b.transactionId); continue; }
    const applied = applyBatch(scene, { transactionId: b.transactionId, commands: b.commands as Batch["commands"] });
    if (applied.ok) scene = applied.scene;
    else if (!hidden) throw new Error(`maya text: the saved board batch ${b.transactionId} does not apply again`);
  }
  return scene;
}
export function restoreTextCheckpoint(checkpoint: TextCheckpoint): TextFold {
  const { sceneBatches: _sceneBatches, initialSceneBatches: _initialSceneBatches, ...data } = structuredClone(checkpoint);
  void _sceneBatches; void _initialSceneBatches;
  // The batches of the checkpoint are its committed board and its pending outputs, in that order (saveTextCheckpoint).
  const streamed = (data.streamBoard ?? []).map((b) => b.batch);
  return { ...data, endedAt: data.session.outcome ? data.session.now : null, scene: shownScene(data.board, [...data.pending.flatMap((p) => p.batches), ...streamed]), initialScene: shownScene(data.board, data.pending.length ? [] : streamed) };
}
