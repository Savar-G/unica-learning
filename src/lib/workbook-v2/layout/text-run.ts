// The texts of a practice fact as one line (Practice-final): "6 × 12 =" has one space on each side of each sign, whatever
// the digits of its numbers, where cells of fixed widths print "6 ×12 =". The line starts at the first text cell and ends
// inside the last one: a longer fact ("99 ÷ 11 =") has narrower spaces, all of one width, and never less than half a
// space. The answer area keeps its own cell.
import type { FaceToken } from "../contract";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, tokenRole } from "../type-roles";
import { roleTextWidth } from "./text-width";
import type { TokenCell } from "./template-types";

/** Each character of the line, and a whole space, has the advance of a digit of the role: 0.6 of its size and its tracking. */
const PITCH = 0.6 * TYPE_ROLES[ROLE.tokens].size + TYPE_ROLES[ROLE.tokens].tracking;
const show = (n: number) => Math.round(n * 100) / 100;

/**
 * The cells of a line of texts from the first text cell, each a space after the one before it, or a problem: a text that
 * is notation or not in the role of the tokens, or a line that does not fit its text cells with spaces of half a space.
 * A cell of an answer area does not change.
 */
export function runCells(cells: readonly TokenCell[], tokens: readonly FaceToken[]): { cells: TokenCell[] } | { problem: string } {
  if (tokens.some((t) => "notation" in t || ("text" in t && tokenRole(t.text) !== ROLE.tokens))) return { problem: "has a text that cannot stand in one line of a fact" };
  const texts = cells.flatMap((cell, i) => {
    const token = tokens[i];
    return cell.text && token && "text" in token ? [{ i, rect: cell.text, text: token.text }] : [];
  });
  if (texts.length === 0) return { cells: [...cells] };
  const start = texts[0].rect.x;
  const last = texts[texts.length - 1];
  const room = last.rect.x + last.rect.w - start;
  // The advance of each text but the last, and the width of the last, which may not pass the end of the room.
  const advances = texts.slice(0, -1).reduce((sum, t) => sum + [...t.text].length * PITCH, 0);
  const width = advances + roleTextWidth(last.text, ROLE.tokens);
  const space = texts.length > 1 ? Math.min(PITCH, (room - width) / (texts.length - 1)) : PITCH;
  const line = texts.map((t) => t.text).join(" ");
  if (space < PITCH / 2) return { problem: `has the line "${line}", which is ${show(width + (texts.length - 1) * PITCH / 2)} points wide with half spaces, and its place is ${show(room)}` };
  const out = [...cells];
  let x = start;
  for (const { i, rect, text } of texts) {
    out[i] = { ...cells[i], text: { ...rect, x, w: roleTextWidth(text, ROLE.tokens) }, align: "left" };
    x += [...text].length * PITCH + space;
  }
  return { cells: out };
}
