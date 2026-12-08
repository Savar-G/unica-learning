// A voice call's room (src/components/maya-voice-room.ts, which re-exports these): its phases, the codes it reports and
// how long it waits.

export type CallPhase = "ready" | "connecting" | "waiting" | "live" | "ending" | "ended" | "failed";
export type MayaState = "listening" | "thinking" | "speaking" | null;

/**
 * Codes a call reports. The caller turns a code into its own words. A code a ticket request threw (for example
 * "voice_unavailable") comes through as it is; any code a screen has no words for is a connection problem.
 */
export type VoiceErrorCode = "technical_issue" | "disconnected" | "no_maya" | "failed" | (string & {});

/** How long the screen waits for Maya to join after connecting. */
export const MAYA_JOIN_MS = 45_000;

/**
 * How long a room joined before the Connect tap waits for the tap (ms). Shorter than the worker's wait for the
 * microphone (MIC_WAIT_MS in src/lib/maya-voice.ts, the ticket's life), so the screen leaves first and the worker never
 * waits for a room the screen still holds. A tap after it joins in full, with a new ticket.
 */
export const PREJOIN_LIFE_MS = 4.5 * 60_000;

/**
 * The longest the tap waits for a join before the tap that is still under way (ms). After it, that join is left and the
 * tap joins in full. Network trouble can still make either join fail; this only bounds the wait on the first.
 */
export const PREJOIN_WAIT_MS = 10_000;

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
