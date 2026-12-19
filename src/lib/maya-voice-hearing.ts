// External (LiveKit Agents 1.9.5): ParticipantTranscriptionOutput streams transcripts on topic lk.transcription with lk.transcription_final, lk.segment_id, and lk.transcribed_track_id.

export const TRANSCRIPTION_TOPIC = "lk.transcription";
export const TRANSCRIPTION_ATTR = { track: "lk.transcribed_track_id", final: "lk.transcription_final", segment: "lk.segment_id" } as const;

export const HEARD_MAX_CHARS = 500;
export const HEARD_MAX_SEGMENTS = 6;

export interface HeardSegment {
  id: string;
  text: string;
  final: boolean;
}

export function childTranscription(input: {
  identity: string;
  attributes: Readonly<Record<string, string>> | undefined;
  child: string;
  maya: string | null;
  microphone: string | null;
}): boolean {
  const track = input.attributes?.[TRANSCRIPTION_ATTR.track];
  if (track) return !!input.microphone && track === input.microphone && (input.identity === input.child || (input.maya !== null && input.identity === input.maya));
  return input.identity === input.child;
}

export function heardSegment(attributes: Readonly<Record<string, string>> | undefined, text: string): HeardSegment | null {
  const id = attributes?.[TRANSCRIPTION_ATTR.segment];
  const words = text.trim().slice(0, HEARD_MAX_CHARS);
  if (!id || !words) return null;
  return { id, text: words, final: attributes?.[TRANSCRIPTION_ATTR.final] === "true" };
}

export function addHeard(line: readonly HeardSegment[], segment: HeardSegment): HeardSegment[] {
  const at = line.findIndex((s) => s.id === segment.id);
  if (at < 0) return [...line, segment].slice(-HEARD_MAX_SEGMENTS);
  if (line[at].final && !segment.final) return [...line];
  return line.map((s, i) => (i === at ? segment : s));
}

export function clearHeard(line: readonly HeardSegment[], ids: ReadonlySet<string>): HeardSegment[] {
  return line.filter((s) => !(s.final && ids.has(s.id)));
}

export function heardFinals(line: readonly HeardSegment[]): Set<string> {
  return new Set(line.filter((s) => s.final).map((s) => s.id));
}

export function heardText(line: readonly HeardSegment[]): string | null {
  const text = line.map((s) => s.text).join(" ").trim();
  return text || null;
}
