// External (LiveKit Agents 1.9.5): inference/tts.js reads word alignment only with provider-specific flags (Cartesia add_timestamps, Inworld timestamp_type: WORD), ElevenLabs is unavailable on LiveKit Inference, and the direct AssemblyAI plugin defaults omitted silence thresholds to 100 ms.
import type { stt, tts } from "@livekit/agents";
import { VOICE_TUNING_DEFAULTS, type SpeechToTextConfig, type TurnSilence, type VoiceConfig, type VoiceTuning } from "@/lib/maya-voice";
import { FakeSpeech, FakeSTT, FakeTTS } from "./fake-providers";

export interface TurnPatience {
  setSilence(limits: TurnSilence): void;
}

export interface Providers {
  stt: stt.STT;
  tts: tts.TTS;
  fakeSpeech: FakeSpeech | null;
  fake: boolean;
  patience: TurnPatience | null;
}

const DIRECT_U3 = new Set(["u3-rt-pro", "u3-rt-pro-beta-1", "universal-3-5-pro", "universal-3-6-pro"]);

export async function makeProviders(
  config: { speechToText: SpeechToTextConfig; voice: VoiceConfig; tuning?: VoiceTuning },
  options: { fakeMsPerChar?: number; fakeTimestamps?: boolean; keyterms?: readonly string[] } = {},
): Promise<Providers> {
  const tuning = config.tuning ?? VOICE_TUNING_DEFAULTS;
  const keyterms = options.keyterms ?? [];
  let speech: stt.STT;
  let fakeSpeech: FakeSpeech | null = null;
  let patience: TurnPatience | null = null;
  if (config.speechToText.provider === "inference") {
    const { inference } = await import("@livekit/agents");
    const c = config.speechToText;
    // External (LiveKit Agents 1.9.5): AssemblyAIOptions types list outdated option names while the gateway expects min_turn_silence and max_turn_silence.
    const modelOptions: Record<string, unknown> = {};
    if (c.model.startsWith("assemblyai/")) {
      modelOptions.min_turn_silence = tuning.sttMinSilenceMs;
      modelOptions.max_turn_silence = tuning.sttMaxSilenceMs;
      if (keyterms.length) modelOptions.keyterms_prompt = [...keyterms];
    } else if (c.model.startsWith("deepgram/") && keyterms.length) modelOptions.keyterm = [...keyterms];
    const inferenceStt = new inference.STT({ model: c.model, language: "en", apiKey: c.apiKey, apiSecret: c.apiSecret, modelOptions: modelOptions as never });
    speech = inferenceStt;
    if (c.model.startsWith("assemblyai/")) patience = { setSilence: ({ minMs, maxMs }) => inferenceStt.updateOptions({ modelOptions: { min_turn_silence: minMs, max_turn_silence: maxMs } as never }) };
  } else if (config.speechToText.provider === "assemblyai") {
    const assemblyai = await import("@livekit/agents-plugin-assemblyai");
    const model = config.speechToText.model as NonNullable<ConstructorParameters<typeof assemblyai.STT>[0]>["speechModel"];
    const direct = new assemblyai.STT({
      apiKey: config.speechToText.apiKey,
      speechModel: model,
      minTurnSilence: tuning.sttMinSilenceMs,
      maxTurnSilence: tuning.sttMaxSilenceMs,
      ...(keyterms.length ? { keytermsPrompt: [...keyterms] } : {}),
      ...(DIRECT_U3.has(String(model)) ? { languageCodes: ["en"] } : {}),
    });
    speech = direct;
    patience = { setSilence: ({ minMs, maxMs }) => direct.updateOptions({ minTurnSilence: minMs, maxTurnSilence: maxMs }) };
  } else {
    fakeSpeech = new FakeSpeech();
    speech = new FakeSTT(fakeSpeech);
  }
  let voice: tts.TTS;
  if (config.voice.provider === "inference") {
    const { inference } = await import("@livekit/agents");
    const c = config.voice;
    voice = new inference.TTS({ model: c.model, voice: c.voice, language: "en", apiKey: c.apiKey, apiSecret: c.apiSecret, modelOptions: { ...c.modelOptions } });
  } else if (config.voice.provider === "inworld") {
    const inworld = await import("@livekit/agents-plugin-inworld");
    voice = new inworld.TTS({ apiKey: config.voice.apiKey, model: config.voice.model, voice: config.voice.voice, timestampType: "WORD" });
  } else {
    voice = new FakeTTS(options.fakeMsPerChar, options.fakeTimestamps);
  }
  return { stt: speech, tts: voice, fakeSpeech, fake: config.speechToText.provider === "fake" && config.voice.provider === "fake", patience };
}
