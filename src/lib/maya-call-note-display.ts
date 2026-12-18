import type { CallNote, NoteTranscriptLine } from "@/lib/maya-call-note";

export const CHILD = "{child}";

const fillName = (s: string, childName: string) => s.split(CHILD).join(childName.trim() || "Your child");

export function noteSentences(note: Pick<CallNote, "sentences" | "warm">, childName: string): string[] {
  return [...note.sentences, ...(note.warm ? [note.warm] : [])].map((s) => fillName(s, childName));
}

export function noteTranscriptLines(note: Pick<CallNote, "transcript">, childName: string): NoteTranscriptLine[] {
  return note.transcript.map((l) => ({ ...l, text: fillName(l.text, childName) }));
}

