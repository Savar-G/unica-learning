// Lines of working on the board (UNI-392): an equation, then each next step of the working written under the one before,
// with the equals signs in one column ("3 × 6 = 18" under "3 × (4 + 2) = 3 × 6"). Every row is reserved when the
// object is created, so the work never moves; each next line is revealed in order with `put`. The core checks each
// line's form (one "=", the board pen's characters, room beside the column), never its math: the math is the caller's.
import { glyphStrokes, missingGlyphs, refuse, type LocalStroke, type LocalTarget, type RefusalBody, type Representation } from "@/lib/board/representation";
import type { Ink, Rect, Target, WorkingCommand } from "@/lib/board/types";

export interface WorkingState {
  /** The lines written so far, first line first. */
  lines: string[];
  /** One seq per written line: the command that wrote it. */
  seqs: number[];
  rows: number;
  /** Cells left of the equals sign's column, and right of it. */
  left: number;
  right: number;
  ink: Ink;
}

export const WORKING_ROWS = { min: 2, max: 8, absent: 4 };
/** Cells reserved right of the equals sign, at least: later lines are often longer than the first ("= 3 × 6"). */
const MIN_RIGHT = 8;
const MAX_WIDTH = 24;

const rowId = (k: number) => `line${k + 1}`;
const rowIndex = (id: string) => (/^line([1-9])$/.test(id) ? Number(id.slice(4)) - 1 : -1);

/** A line's two sides around its one equals sign, trimmed; or why it is not a line of working. */
function sides(text: string): { lhs: string; rhs: string } | RefusalBody {
  const parts = text.split("=");
  if (parts.length !== 2) return refuse("invalid_command", "A line of working has exactly one \"=\".");
  const [lhs, rhs] = parts.map((x) => x.trim());
  if (rhs === "") return refuse("invalid_command", "A line of working has something right of its \"=\".");
  return { lhs, rhs };
}

/** A line as the board writes it ("lhs = rhs"), when its "=" can sit in the column; or why it does not fit. */
function fit(state: Pick<WorkingState, "left" | "right">, text: string): { text: string } | RefusalBody {
  const s = sides(text);
  if ("code" in s) return s;
  const line = `${s.lhs}${s.lhs ? " " : ""}= ${s.rhs}`;
  const before = s.lhs ? s.lhs.length + 1 : 0;
  if (before > state.left) return refuse("no_room", `The left side "${s.lhs}" is wider than the first line's: it would not line up its "=".`);
  if (s.rhs.length + 1 > state.right) return refuse("no_room", `The right side "${s.rhs}" does not fit beside the column.`);
  return { text: line };
}

const lineRect = (state: WorkingState, k: number): Rect => ({ x: 0, y: k, w: state.left + 1 + state.right, h: 1 });

export const working: Representation<WorkingState, WorkingCommand> = {
  op: "working",
  create(cmd, ctx) {
    const missing = missingGlyphs(ctx.glyphs, cmd.text);
    if (missing.length > 0) return refuse("unsupported", `The board pen cannot write ${missing.map((c) => `"${c}"`).join(", ")} yet.`);
    const s = sides(cmd.text);
    if ("code" in s) return s;
    const rows = cmd.rows ?? WORKING_ROWS.absent;
    const left = s.lhs ? s.lhs.length + 1 : 0;
    const right = Math.max(MIN_RIGHT, s.rhs.length + 1);
    if (left + 1 + right > MAX_WIDTH) return refuse("no_room", "The first line is too long for lines of working.");
    const state: WorkingState = { lines: [], seqs: [], rows, left, right, ink: cmd.ink ?? "blue" };
    const first = fit(state, cmd.text);
    if ("code" in first) return first;
    return { state: { ...state, lines: [first.text], seqs: [ctx.seq] }, size: { w: left + 1 + right, h: rows } };
  },
  targets(state, objectId) {
    const whole: LocalTarget = { target: { objectId, part: "whole" }, label: objectId, writable: false, value: state.lines.join("; "), rect: { x: 0, y: 0, w: state.left + 1 + state.right, h: state.rows } };
    return [
      whole,
      ...Array.from({ length: state.rows }, (_, k): LocalTarget => ({
        target: { objectId, part: "row", rowId: rowId(k) },
        label: `${objectId} line ${k + 1}`,
        writable: k === state.lines.length,
        value: state.lines[k] ?? null,
        rect: lineRect(state, k),
      })),
    ];
  },
  put(state, target: Target, value, _ink, ctx) {
    const k = target.part === "row" ? rowIndex(target.rowId) : -1;
    if (k < 0 || k >= state.rows) return refuse("unknown_target", `Lines of working have rows "line1" to "${rowId(state.rows - 1)}".`);
    if (k < state.lines.length) return refuse("already_written", `Line ${k + 1} is already written.`);
    if (k > state.lines.length) return refuse("not_allowed", `Write line ${state.lines.length + 1} first: the working goes one line at a time.`);
    if (value === undefined) return refuse("invalid_command", "A line of working needs its text.");
    const missing = missingGlyphs(ctx.glyphs, value);
    if (missing.length > 0) return refuse("unsupported", `The board pen cannot write ${missing.map((c) => `"${c}"`).join(", ")} yet.`);
    const line = fit(state, value);
    if ("code" in line) return line;
    return { ...state, lines: [...state.lines, line.text], seqs: [...state.seqs, ctx.seq] };
  },
  reserved(state) {
    // The rows still to come: an arrow keeps clear of them, so a later line never meets it.
    return { strokes: [], boxes: Array.from({ length: state.rows - state.lines.length }, (_, i) => lineRect(state, state.lines.length + i)) };
  },
  draw(state, objectId, ctx) {
    return state.lines.flatMap((text, k): LocalStroke[] => {
      const x = state.left - (text.indexOf("=") > 0 ? text.indexOf("=") : 0);
      const target: Target = { objectId, part: "row", rowId: rowId(k) };
      return glyphStrokes(ctx.glyphs, text, { x, y: k, w: text.length, h: 1 }, { objectId, target, layer: "math", ink: state.ink, width: 0.07, seq: state.seqs[k] }, rowId(k));
    });
  },
};
