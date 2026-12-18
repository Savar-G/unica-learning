import { applyBatch, boardView, createScene, type Batch } from "@/lib/board";
import { fitView, type PlayStep } from "@/lib/board-svg";
import type { ColumnsQuestion } from "@/lib/desk";

export interface QuestionBoard {
  steps: PlayStep[];
  batch: Batch;
  viewBox: string;
}

export function questionBoard(question: ColumnsQuestion | null): QuestionBoard | null {
  if (!question) return null;
  const [top, bottom] = question.operands;
  const batch = {
    transactionId: "desk-question",
    commands: [{
      op: "columns", id: "question", operation: question.kind,
      operands: [{ id: "top", value: String(top) }, { id: "bottom", value: String(bottom) }],
      place: { region: "main" },
    }],
  };
  const r = applyBatch(createScene(), batch);
  if (!r.ok) return null;
  return { batch, steps: [{ drawn: r.drawn, erased: r.erased, view: boardView(r.scene) }], viewBox: fitView(r.drawn, 0.06) };
}
