// The board texts the gate holds to the note rule (#604, UNI-392): a note (`write`), a line of working (`working`) and
// each later line put on its "line2", "line3"... rows. Each must be exactly a code line's board text when it has a
// number, so no equation reaches the board that code did not compute. Every other text keeps the own-numbers rule.

/** Reads a trace's board in order: for each command, the note text it writes, or undefined when it writes none (or none as text). */
export function noteTexts(): (command: unknown) => string | undefined {
  const working = new Set<string>();
  return (command) => {
    const x = command as { op?: unknown; id?: unknown; text?: unknown; value?: unknown; target?: { objectId?: unknown; rowId?: unknown } };
    if (x.op === "working" && typeof x.id === "string") working.add(x.id);
    if (x.op === "write" || x.op === "working") return typeof x.text === "string" ? x.text : undefined;
    const line = x.op === "put" && typeof x.target?.objectId === "string" && working.has(x.target.objectId) && /^line\d+$/.test(String(x.target.rowId));
    return line && typeof x.value === "string" ? x.value : undefined;
  };
}
