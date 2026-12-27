import { limitsOf, PAUSES, TIME_LIMITS, type Session } from "@/lib/maya";
import type { AnswerValue, QuestionPackage } from "@/lib/question-package";

export const VOICE_AGENT_NAME = "maya-voice";
export const VOICE_TOKEN_TTL_SECONDS = 5 * 60;
export const RECONNECT_GRACE_MS = 30_000;
// External (LiveKit): full reconnect sends a participant leave event before rejoining ~2 s later, so leave alone cannot immediately end a call.
export const REJOIN_AFTER_LEAVE_MS = 5_000;
export const CONNECTION_LEASE_MS = 15_000;
export const CONNECTION_RENEW_MS = 5_000;
export const JOIN_WAIT_MS = 2 * 60_000;
export const MIC_WAIT_MS = VOICE_TOKEN_TTL_SECONDS * 1000;
export const UNSURE_CONFIDENCE = 0.6;
export const VOICE_CALL_STALE_MS = TIME_LIMITS.endAtMs + 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const voiceRoom = (callId: string) => `maya-call-${callId}`;
export const childIdentity = (childId: string) => `child-${childId}`;

export function callOfRoom(room: string): string | null {
  const m = /^maya-call-(.+)$/.exec(room);
  return m && UUID.test(m[1]) ? m[1] : null;
}

export const ATTR = { call: "maya.call", parent: "maya.parent", child: "maya.child" } as const;

export function childGrant(callId: string) {
  return {
    room: voiceRoom(callId),
    roomJoin: true,
    roomCreate: false,
    roomList: false,
    roomRecord: false,
    roomAdmin: false,
    ingressAdmin: false,
    canPublish: true,
    canPublishSources: ["microphone"] as const,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
    hidden: false,
    recorder: false,
    agent: false,
  };
}

export interface VoiceTicket {
  url: string;
  token: string;
  room: string;
  identity: string;
  expiresAt: string;
}

export interface VoiceCallFacts {
  id: string;
  parentId: string;
  childId: string;
  mode: "text" | "voice";
  status: "live" | "ended";
}

export function checkJoiner(input: { room: string; call: VoiceCallFacts; identity: string; attributes: Readonly<Record<string, string>> }):
  | { ok: true }
  | { ok: false; reason: "wrong_room" | "not_voice" | "ended" | "wrong_child" | "wrong_family" } {
  const { call } = input;
  if (callOfRoom(input.room) !== call.id) return { ok: false, reason: "wrong_room" };
  if (call.mode !== "voice") return { ok: false, reason: "not_voice" };
  if (call.status !== "live") return { ok: false, reason: "ended" };
  if (input.identity !== childIdentity(call.childId) || input.attributes[ATTR.child] !== call.childId) return { ok: false, reason: "wrong_child" };
  if (input.attributes[ATTR.parent] !== call.parentId || input.attributes[ATTR.call] !== call.id) return { ok: false, reason: "wrong_family" };
  return { ok: true };
}

export type ChildPresence = "other" | "joined" | "here";

export function childPresence(input: Parameters<typeof checkJoiner>[0] & { tracks: Iterable<{ source?: unknown }>; microphone: unknown }): ChildPresence {
  if (!checkJoiner(input).ok) return "other";
  for (const t of input.tracks) if (t.source === input.microphone) return "here";
  return "joined";
}

export type SpeechToTextConfig =
  | { provider: "fake" }
  | { provider: "assemblyai"; model: string; apiKey: string }
  | { provider: "inference"; model: InferenceSttModel; apiKey: string; apiSecret: string };
export type VoiceConfig =
  | { provider: "fake" }
  | { provider: "inworld"; model: string; voice: string; apiKey: string }
  | { provider: "inference"; model: InferenceTtsModel; voice: string; apiKey: string; apiSecret: string; modelOptions: Readonly<Record<string, string | boolean>> };

export const STT_DEFAULT_MODEL = "universal-3-6-pro";
export const TTS_DEFAULT_MODEL = "inworld-tts-2";

export const INFERENCE_STT_MODELS = ["assemblyai/universal-3-6-pro", "assemblyai/universal-3-5-pro", "assemblyai/universal-streaming", "deepgram/flux-general-en"] as const;
export type InferenceSttModel = (typeof INFERENCE_STT_MODELS)[number];
export const INFERENCE_STT_DEFAULT: InferenceSttModel = "assemblyai/universal-3-6-pro";

// External (LiveKit Agents 1.9.5): inference/tts.js reads word alignment only with provider-specific flags (Cartesia add_timestamps, Inworld timestamp_type: WORD).
export const INFERENCE_TTS_MODELS = {
  "inworld/inworld-tts-2": { timestamp_type: "WORD" },
  "cartesia/sonic-3.6": { add_timestamps: true },
} as const satisfies Record<string, Readonly<Record<string, string | boolean>>>;
export type InferenceTtsModel = keyof typeof INFERENCE_TTS_MODELS;
export const INFERENCE_TTS_DEFAULT: InferenceTtsModel = "cartesia/sonic-3.6";
export const INFERENCE_VOICE_DEFAULT = "f786b574-daa5-4673-aa0c-cbe3e8534c02";

export const PRIVACY_MARKERS = ["assemblyai-optout", "inworld-retention", "livekit-inference-zdr", "child-use-approved"] as const;
export type PrivacyMarker = (typeof PRIVACY_MARKERS)[number];

export function requiredMarkers(stt: SpeechToTextConfig["provider"], tts: VoiceConfig["provider"]): PrivacyMarker[] {
  const out: PrivacyMarker[] = [];
  if (stt === "assemblyai") out.push("assemblyai-optout");
  if (tts === "inworld") out.push("inworld-retention");
  if (stt === "inference" || tts === "inference") out.push("livekit-inference-zdr");
  if (stt !== "fake" || tts !== "fake") out.push("child-use-approved");
  return out;
}

export interface VoiceTuning {
  sttMinSilenceMs: number;
  sttMaxSilenceMs: number;
  sttNumberMinSilenceMs: number;
  sttNumberSilenceMs: number;
  turnMinDelayMs: number;
  numberContinueMs: number;
  interruptMinMs: number;
  interruptMinWords: number;
  // External (STT engines): external STT hallucinates phantom words on digital silence, so drop finals with no VAD speech and peak below threshold.
  dropSilentPeakDbfs: number | null;
  detectorMinSilenceMs: number;
}

export const VOICE_TUNING_DEFAULTS: VoiceTuning = {
  sttMinSilenceMs: 400,
  sttMaxSilenceMs: 1600,
  sttNumberMinSilenceMs: 512,
  sttNumberSilenceMs: 2500,
  turnMinDelayMs: 100,
  numberContinueMs: 1500,
  interruptMinMs: 300,
  interruptMinWords: 0,
  dropSilentPeakDbfs: -50,
  detectorMinSilenceMs: 250,
};

const TUNING_SETTINGS = [
  { env: "MAYA_STT_MIN_SILENCE_MS", field: "sttMinSilenceMs", min: 0, max: 2000 },
  { env: "MAYA_STT_MAX_SILENCE_MS", field: "sttMaxSilenceMs", min: 100, max: 10_000 },
  { env: "MAYA_STT_NUMBER_MIN_SILENCE_MS", field: "sttNumberMinSilenceMs", min: 0, max: 2000 },
  { env: "MAYA_STT_NUMBER_SILENCE_MS", field: "sttNumberSilenceMs", min: 100, max: 10_000 },
  { env: "MAYA_TURN_MIN_DELAY_MS", field: "turnMinDelayMs", min: 0, max: 2000 },
  { env: "MAYA_NUMBER_CONTINUE_MS", field: "numberContinueMs", min: 0, max: 3000 },
  { env: "MAYA_INTERRUPT_MIN_MS", field: "interruptMinMs", min: 0, max: 2000 },
  { env: "MAYA_INTERRUPT_MIN_WORDS", field: "interruptMinWords", min: 0, max: 5 },
  { env: "MAYA_DETECTOR_MIN_SILENCE_MS", field: "detectorMinSilenceMs", min: 100, max: 2000 },
] as const satisfies readonly { env: string; field: Exclude<keyof VoiceTuning, "dropSilentPeakDbfs">; min: number; max: number }[];

export interface TurnSilence {
  minMs: number;
  maxMs: number;
}

export function turnSilences(tuning: VoiceTuning): { normal: TurnSilence; number: TurnSilence } {
  const normal = { minMs: tuning.sttMinSilenceMs, maxMs: tuning.sttMaxSilenceMs };
  const minMs = Math.max(normal.minMs, tuning.sttNumberMinSilenceMs);
  return { normal, number: { minMs, maxMs: Math.max(tuning.sttNumberSilenceMs, minMs) } };
}

export function voiceTuning(env: Readonly<Record<string, string | undefined>>): { tuning: VoiceTuning; problems: string[] } {
  const tuning: VoiceTuning = { ...VOICE_TUNING_DEFAULTS };
  const problems: string[] = [];
  for (const { env: name, field, min, max } of TUNING_SETTINGS) {
    const raw = value(env, name);
    if (!raw) continue;
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) problems.push(`${name} must be a whole number from ${min} to ${max}, not "${raw}"`);
    else tuning[field] = n;
  }
  const drop = value(env, "MAYA_DROP_SILENT_PEAK_DBFS");
  if (drop === "off") tuning.dropSilentPeakDbfs = null;
  else if (drop) {
    const n = Number(drop);
    if (!/^-?\d+(?:\.\d+)?$/.test(drop) || n < -120 || n > 0) problems.push(`MAYA_DROP_SILENT_PEAK_DBFS must be "off" or a level from -120 to 0 (dBFS), not "${drop}"`);
    else tuning.dropSilentPeakDbfs = n;
  }
  if (!problems.length) {
    if (tuning.sttMaxSilenceMs < tuning.sttMinSilenceMs) problems.push("MAYA_STT_MAX_SILENCE_MS must not be less than MAYA_STT_MIN_SILENCE_MS");
    if (tuning.sttNumberSilenceMs < tuning.sttMaxSilenceMs) problems.push("MAYA_STT_NUMBER_SILENCE_MS must not be less than MAYA_STT_MAX_SILENCE_MS");
    if (tuning.sttNumberSilenceMs < tuning.sttNumberMinSilenceMs) problems.push("MAYA_STT_NUMBER_SILENCE_MS must not be less than MAYA_STT_NUMBER_MIN_SILENCE_MS");
  }
  return { tuning, problems };
}

export type ProvidersResult =
  | { ok: true; speechToText: SpeechToTextConfig; voice: VoiceConfig; tuning: VoiceTuning; ids: { speechToText: string; voice: string } }
  | { ok: false; problems: string[] };

const value = (env: Readonly<Record<string, string | undefined>>, name: string) => env[name]?.trim() || "";
// External (LiveKit Inference): model strings delimit provider/model/voice with '/', ':', and spaces, disallowing them in voice IDs.
const VOICE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const has = <T extends string>(list: readonly T[], v: string): v is T => (list as readonly string[]).includes(v);

export function voiceProviders(env: Readonly<Record<string, string | undefined>>): ProvidersResult {
  const problems: string[] = [];
  let speechToText: SpeechToTextConfig = { provider: "fake" };
  let voice: VoiceConfig = { provider: "fake" };
  const livekit = () => {
    const apiKey = value(env, "LIVEKIT_API_KEY");
    const apiSecret = value(env, "LIVEKIT_API_SECRET");
    return { apiKey, apiSecret, missing: !apiKey || !apiSecret };
  };
  const stt = value(env, "MAYA_STT").toLowerCase() || "fake";
  if (stt === "assemblyai") {
    const apiKey = value(env, "ASSEMBLYAI_API_KEY");
    if (!apiKey) problems.push("MAYA_STT is assemblyai, but ASSEMBLYAI_API_KEY is not set");
    speechToText = { provider: "assemblyai", model: value(env, "MAYA_STT_MODEL") || STT_DEFAULT_MODEL, apiKey };
  } else if (stt === "inference") {
    const { apiKey, apiSecret, missing } = livekit();
    if (missing) problems.push("MAYA_STT is inference, but LIVEKIT_API_KEY and LIVEKIT_API_SECRET are not both set");
    const model = value(env, "MAYA_STT_MODEL") || INFERENCE_STT_DEFAULT;
    if (has(INFERENCE_STT_MODELS, model)) speechToText = { provider: "inference", model, apiKey, apiSecret };
    else problems.push(`MAYA_STT is inference, but MAYA_STT_MODEL "${model}" is not one of ${INFERENCE_STT_MODELS.join(", ")}`);
  } else if (stt !== "fake") problems.push(`MAYA_STT must be fake, inference or assemblyai, not "${stt}"`);
  const tts = value(env, "MAYA_TTS").toLowerCase() || "fake";
  if (tts === "inworld") {
    const apiKey = value(env, "INWORLD_API_KEY");
    const id = value(env, "MAYA_VOICE");
    if (!apiKey) problems.push("MAYA_TTS is inworld, but INWORLD_API_KEY is not set");
    if (!id) problems.push("MAYA_TTS is inworld, but MAYA_VOICE (the Inworld voice id) is not set");
    voice = { provider: "inworld", model: value(env, "MAYA_TTS_MODEL") || TTS_DEFAULT_MODEL, voice: id, apiKey };
  } else if (tts === "inference") {
    const { apiKey, apiSecret, missing } = livekit();
    if (missing) problems.push("MAYA_TTS is inference, but LIVEKIT_API_KEY and LIVEKIT_API_SECRET are not both set");
    const model = value(env, "MAYA_TTS_MODEL") || INFERENCE_TTS_DEFAULT;
    const id = value(env, "MAYA_VOICE") || (model === INFERENCE_TTS_DEFAULT ? INFERENCE_VOICE_DEFAULT : "");
    if (!id) problems.push("MAYA_TTS is inference, but MAYA_VOICE (the voice id) is not set");
    else if (!VOICE_ID.test(id)) problems.push("MAYA_VOICE must be a voice id: letters, digits, '.', '_' or '-', at most 100");
    if (has(Object.keys(INFERENCE_TTS_MODELS) as InferenceTtsModel[], model)) voice = { provider: "inference", model, voice: id, apiKey, apiSecret, modelOptions: INFERENCE_TTS_MODELS[model] };
    else problems.push(`MAYA_TTS is inference, but MAYA_TTS_MODEL "${model}" is not one of ${Object.keys(INFERENCE_TTS_MODELS).join(", ")}`);
  } else if (tts !== "fake") problems.push(`MAYA_TTS must be fake, inference or inworld, not "${tts}"`);
  const { tuning, problems: tuningProblems } = voiceTuning(env);
  problems.push(...tuningProblems);
  const listed = value(env, "MAYA_VOICE_PRIVACY_CONFIRMED").split(",").map(s => s.trim()).filter(Boolean);
  for (const m of listed) if (!has(PRIVACY_MARKERS, m)) problems.push(`MAYA_VOICE_PRIVACY_CONFIRMED has an unknown marker "${m}"`);
  const confirmed = new Set(listed);
  const sttRoute = stt === "assemblyai" || stt === "inference" ? stt : "fake";
  const ttsRoute = tts === "inworld" || tts === "inference" ? tts : "fake";
  for (const m of requiredMarkers(sttRoute, ttsRoute)) if (!confirmed.has(m)) problems.push(`MAYA_VOICE_PRIVACY_CONFIRMED must include ${m}`);
  if (problems.length) return { ok: false, problems };
  return { ok: true, speechToText, voice, tuning, ids: { speechToText: providerId(speechToText), voice: providerId(voice) } };
}

export function providerId(p: SpeechToTextConfig | VoiceConfig): string {
  if (p.provider === "fake") return "fake";
  if (p.provider === "assemblyai") return `assemblyai/${p.model}`;
  if (p.provider === "inworld") return `inworld/${p.model}/${p.voice}`;
  return "voice" in p ? `inference/${p.model}/${p.voice}` : `inference/${p.model}`;
}

export type VoiceEngine = "live" | "classic";
export function voiceEngine(env: Readonly<Record<string, string | undefined>>, voice: VoiceConfig): VoiceEngine {
  return value(env, "MAYA_VOICE_ENGINE").toLowerCase() === "classic" || voice.provider !== "inference" ? "classic" : "live";
}

export function engineBegun(call: { startedAt: string | null; live: { text: { live?: object } } | null }): VoiceEngine | null {
  return call.live?.text.live ? "live" : call.startedAt !== null ? "classic" : null;
}

export function asksWordTimings(v: VoiceConfig): boolean {
  return v.provider === "inworld" || (v.provider === "inference" && Object.keys(v.modelOptions).length > 0);
}

export function livekitProject(env: Readonly<Record<string, string | undefined>>): { url: string; apiKey: string; apiSecret: string } | null {
  const url = value(env, "LIVEKIT_URL");
  const apiKey = value(env, "LIVEKIT_API_KEY");
  const apiSecret = value(env, "LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret || !/^wss?:\/\//.test(url)) return null;
  return { url, apiKey, apiSecret };
}

export interface Heard {
  text: string;
  confidence?: number;
}

export function childTurnFrom(finals: readonly (readonly Heard[])[]): { text: string; uncertain: boolean; alternatives: string[] } | null {
  const best = finals.map((alts) => alts[0]).filter((h): h is Heard => !!h && h.text.trim().length > 0);
  if (best.length === 0) return null;
  const unsure = finals.filter((alts) => alts[0] && alts[0].text.trim() && typeof alts[0].confidence === "number" && alts[0].confidence < UNSURE_CONFIDENCE);
  const alternatives = [...new Set(unsure.flatMap((alts) => alts.slice(1).map((h) => h.text.trim()).filter(Boolean)))].slice(0, 4);
  return { text: best.map((h) => h.text.trim()).join(" "), uncertain: unsure.length > 0, alternatives };
}

export function normalizeTranscript(text: string): string {
  return text.toLowerCase().replace(/[-‐-―]+/g, " ").replace(/[^\p{L}\p{N}\s]+/gu, "").replace(/\s+/g, " ").trim();
}

export function endsInOpenNumber(text: string): boolean {
  const end = text.trim().replace(/[\s.,!?;:-]+$/, "");
  return /(?:^|[\s-])(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and|[2-9]0)$/i.test(end);
}

const NUMBER_STATES: readonly Session["state"][] = ["ASSESS", "MODEL_EXAMPLE", "TRY_TARGET", "GUIDE_TARGET", "CHECK"];
const NUMBER_QUESTION = /\b(?:what(?! part\b)|how many|how much|which number|work out|can you (?:add|subtract|multiply|divide|find|do|try|solve))\b/i;
const NUMBER_REQUEST = /\b(?:try|work out|find|solve|add|subtract|multiply|divide)\b/i;

export function asksForNumber(say: string, state: Session["state"]): boolean {
  if (!NUMBER_STATES.includes(state)) return false;
  const last = say.trim().split(/(?<=[.?!])\s+/).filter(Boolean).at(-1) ?? "";
  return (last.endsWith("?") ? NUMBER_QUESTION : NUMBER_REQUEST).test(last);
}

// External (AssemblyAI): STT limits keyterms to at most 100 entries of 50 characters each.
export const MAX_KEYTERMS = 100;
export const MAX_KEYTERM_CHARS = 50;

export const CONFUSABLE_NUMBER_WORDS = [
  "thirteen", "thirty", "fourteen", "forty", "fifteen", "fifty", "sixteen", "sixty", "seventeen", "seventy", "eighteen", "eighty", "nineteen", "ninety",
] as const;
export const MATH_KEYTERMS = [
  "carried", "regroup", "regrouped", "borrow", "ones", "tens", "hundreds", "plus", "minus", "times", "divided by", "equals", "remainder", "numerator", "denominator", "decimal",
] as const;

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function wholeWords(n: number): string | null {
  if (!Number.isInteger(n) || n < 0 || n > 9999) return null;
  if (n < 20) return ONES[n];
  if (n < 100) return n % 10 ? `${TENS[Math.floor(n / 10)]}-${ONES[n % 10]}` : TENS[n / 10];
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${wholeWords(n % 100)}` : ""}`;
  return `${ONES[Math.floor(n / 1000)]} thousand${n % 1000 ? ` ${wholeWords(n % 1000)}` : ""}`;
}

function spokenNumber(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) return null;
  if (Number.isInteger(n)) return wholeWords(n);
  const [whole, decimals] = String(n).split(".");
  const head = wholeWords(Number(whole));
  if (head === null || !decimals || !/^\d{1,4}$/.test(decimals)) return null;
  return `${head} point ${[...decimals].map((d) => ONES[Number(d)]).join(" ")}`;
}

function numbersOfValue(v: AnswerValue): number[] {
  switch (v.type) {
    case "number": case "quantity": return [v.value];
    case "fraction": return [v.numerator, v.denominator];
    case "mixed": return [v.whole, v.numerator, v.denominator];
    case "remainder": return [v.quotient, v.remainder];
    case "compound": return v.parts.map((p) => p.value);
    case "time": return [v.hours, v.minutes];
    default: return [];
  }
}

const numbersOfOperand = (o: unknown): number[] =>
  typeof o === "number" ? [o] : o !== null && typeof o === "object" && "type" in o ? numbersOfValue(o as AnswerValue) : [];

function reversed(n: number): number | null {
  if (!Number.isInteger(n) || n < 10) return null;
  const r = Number([...String(n)].reverse().join(""));
  return r === n ? null : r;
}

export function callKeyterms(pkg: QuestionPackage | null): string[] {
  const numbers: number[] = [];
  if (pkg) {
    const answers = pkg.answer ? numbersOfValue(pkg.answer.value) : [];
    numbers.push(...answers);
    for (const w of pkg.wrongAnswers) numbers.push(...numbersOfValue(w.value));
    for (const o of (pkg.operation?.operands ?? []) as unknown[]) numbers.push(...numbersOfOperand(o));
    const main = pkg.answer && (pkg.answer.value.type === "number" || pkg.answer.value.type === "quantity") ? pkg.answer.value.value : null;
    if (main !== null) {
      for (const near of [main + 1, main - 1, main + 10, main - 10]) numbers.push(near);
      const flipped = reversed(main);
      if (flipped !== null) numbers.push(flipped);
    }
  }
  const terms: string[] = [];
  const add = (term: string | null) => { if (term && term.length <= MAX_KEYTERM_CHARS) terms.push(term); };
  const fixed = CONFUSABLE_NUMBER_WORDS.length + MATH_KEYTERMS.length;
  const seenNumbers = new Set<string>();
  for (const n of numbers) {
    if (!Number.isFinite(n) || n < 0 || seenNumbers.has(String(n))) continue;
    seenNumbers.add(String(n));
    add(String(n));
    add(spokenNumber(n));
  }
  const questionTerms = [...new Set(terms.map((t) => t.toLowerCase()))].slice(0, MAX_KEYTERMS - fixed);
  const out = [...questionTerms];
  for (const w of [...CONFUSABLE_NUMBER_WORDS, ...MATH_KEYTERMS]) if (!out.includes(w)) out.push(w);
  return out.slice(0, MAX_KEYTERMS);
}

export const GREETING_ID = "greeting.hello";
export const GREETING_TEXT = "I can make mistakes, so tell me if something sounds wrong.";

export type ConnectionKind = "agent_joined" | "agent_left" | "child_joined" | "child_left";
export interface ConnectionEvent {
  kind: ConnectionKind;
  at: number;
}

export function connectedSeconds(events: readonly ConnectionEvent[], endAt: number): number {
  const sorted = [...events].filter(e => e.at <= endAt).sort((a, b) => a.at - b.at);
  let child = false;
  let agentUntil = -Infinity;
  let previous = sorted[0]?.at ?? endAt;
  let total = 0;
  for (const e of sorted) {
    if (child) total += Math.max(0, Math.min(e.at, agentUntil) - previous);
    if (e.kind === "child_joined") child = true;
    if (e.kind === "child_left") child = false;
    if (e.kind === "agent_joined") agentUntil = e.at + CONNECTION_LEASE_MS;
    if (e.kind === "agent_left") { agentUntil = -Infinity; child = false; }
    previous = e.at;
  }
  if (child) total += Math.max(0, Math.min(endAt, agentUntil) - previous);
  return Math.round(total / 1000);
}

const HELLO_RETRY_MS = 1_000;

export function nextTickAt(
  session: Pick<Session, "outcome" | "startedAt" | "expect" | "waitingSince" | "silence" | "state" | "limits" | "helloDue">,
  at: { speechEndedAt: number | null; lastTickAt: number | null },
): number | null {
  if (session.outcome || session.startedAt === null) return null;
  const limits = limitsOf(session);
  const times: number[] = [session.startedAt + limits.closingAtMs, session.startedAt + limits.endAtMs];
  if (session.expect === "child" && session.waitingSince !== null) {
    const quietFrom = Math.max(session.waitingSince, at.speechEndedAt ?? 0);
    if (session.helloDue) times.push(Math.max(quietFrom + PAUSES.firstWordsMs, (at.lastTickAt ?? 0) + HELLO_RETRY_MS));
    else if (session.silence === "none") times.push(quietFrom + (session.state === "WAIT_WRITE" ? PAUSES.writeCheckMs : PAUSES.thinkCheckMs));
    else if (session.silence === "checked") times.push(quietFrom + PAUSES.noResponseMs);
  }
  const ahead = times.filter((t) => at.lastTickAt === null || t > at.lastTickAt);
  return ahead.length ? Math.min(...ahead) : null;
}
