import { ReadableStream } from "node:stream/web";
import { USERDATA_TIMED_TRANSCRIPT, voice } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import { speechKey } from "@/lib/maya/speech";
import type { UtteranceProbe } from "./telemetry";
import { SPEECH_SCOPE_DATA, speechSentences, speechWords, type BoardSpeech, type SpeechScope } from "@/lib/board-speech";
import { spokenStream, spokenWords } from "@/lib/maya-voice-spoken";
import { delivery, deliveryLog, LeadTrim } from "./voice-delivery";

export async function countedSynthesis(
  text: ReadableStream<string> | AsyncIterable<string>,
  synthesize: (text: ReadableStream<string>) => Promise<ReadableStream<AudioFrame> | null>,
  count: (text: string) => void,
  probe?: UtteranceProbe,
): Promise<ReadableStream<AudioFrame> | null> {
  let sent = "";
  const chunks = text[Symbol.asyncIterator]();
  const spoken = spokenStream();
  const frames = await synthesize(new ReadableStream<string>({
    async pull(controller) {
      for (;;) {
        const { value, done } = await chunks.next();
        const said = done ? spoken.end() : spoken.push(value);
        if (said) {
          if (!sent) probe?.request();
          sent += said;
          controller.enqueue(said);
        }
        if (done) return controller.close();
        if (said) return;
      }
    },
    async cancel() { await chunks.return?.(); },
  }));
  if (!frames) return null;
  const reader = frames.getReader();
  let heard = false;
  let counted = false;
  const charge = () => {
    if (!heard || counted) return;
    counted = true;
    try { count(sent); } catch { }
  };
  return new ReadableStream<AudioFrame>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) { charge(); return controller.close(); }
        if (!heard) probe?.firstFrame();
        heard = true;
        controller.enqueue(value);
      } catch (e) {
        charge();
        controller.error(e);
      }
    },
    async cancel(reason) {
      probe?.cancel?.();
      charge();
      await reader.cancel(reason);
    },
  });
}

export interface SilentSpeech {
  scope: SpeechScope;
  text: string;
  heardAny: boolean;
  failed: boolean;
}

export function boardAudio(
  text: ReadableStream<string> | AsyncIterable<string>,
  synthesize: (text: ReadableStream<string>) => Promise<ReadableStream<AudioFrame> | null>,
  board: BoardSpeech,
  scope: SpeechScope,
  silent?: (speech: SilentSpeech) => void,
  gate = true,
): ReadableStream<AudioFrame> {
  const abort = new AbortController();
  let current: ReadableStreamDefaultReader<AudioFrame> | null = null;
  let ahead: Promise<ReadableStream<AudioFrame> | null> | null = null;
  const retireAhead = () => {
    const next = ahead;
    ahead = null;
    void next?.then(frames => frames?.cancel(scope)).catch(() => {});
  };
  return new ReadableStream<AudioFrame>({
    async start(controller) {
      const stale = () => {
        if (abort.signal.aborted) return true;
        if (board.owns(scope)) return false;
        controller.close();
        return true;
      };
      const requested = new Map<number, number>();
      const synthesizeSentence = (index: number) => {
        requested.set(index, Date.now());
        const spoken = spokenSentences[index].join(" ");
        return synthesize(new ReadableStream<string>({ start(c) { c.enqueue(spoken); c.close(); } }));
      };
      let full = "";
      let heardAny = false;
      const unheard = async (failed: boolean) => {
        if (abort.signal.aborted || !board.owns(scope)) return;
        await board.show(scope);
        silent?.({ scope, text: full, heardAny, failed });
      };
      const sentences: string[] = [];
      const spokenSentences: string[][] = [];
      let textDone = false;
      let textError: unknown = null;
      const waiter: { wake: (() => void) | null } = { wake: null };
      let playing = -1;
      const known = (more: string[], spoken: string[][]) => {
        sentences.push(...more);
        spokenSentences.push(...spoken);
        if (!ahead && playing >= 0 && playing + 1 < sentences.length && !abort.signal.aborted) {
          ahead = synthesizeSentence(playing + 1);
          void ahead.catch(() => {});
        }
        waiter.wake?.();
      };
      abort.signal.addEventListener("abort", () => waiter.wake?.(), { once: true });
      void (async () => {
        let rest = "";
        try {
          for await (const chunk of text) {
            if (abort.signal.aborted) return;
            full += chunk;
            if (gate) continue;
            rest += chunk;
            const parts = speechSentences(rest);
            const whole = parts.length && /[.!?]["')\]]*\s*$/.test(rest) ? parts : parts.slice(0, -1);
            if (!whole.length) continue;
            rest = parts.slice(whole.length).join(" ");
            known(whole, whole.map(s => spokenWords(s)));
          }
          if (gate) {
            const all = speechSentences(full);
            const spokenAll = spokenWords(full);
            let first = 0;
            known(all, all.map(sentence => {
              const count = speechWords(sentence).length;
              const said = spokenAll.slice(first, first + count);
              first += count;
              return said.length === count ? said : spokenWords(sentence);
            }));
          } else if (rest.trim()) {
            const last = speechSentences(rest);
            known(last, last.map(s => spokenWords(s)));
          }
        } catch (e) { textError = e; }
        finally { textDone = true; waiter.wake?.(); }
      })();
      const next = async (index: number) => {
        while (index >= sentences.length && !textDone && !abort.signal.aborted) await new Promise<void>(resolve => { waiter.wake = resolve; });
        waiter.wake = null;
        if (textError) throw textError;
        return index < sentences.length && !abort.signal.aborted ? sentences[index] : null;
      };
      try {
        if (stale()) return;
        let offsetMs = 0;
        let words = 0;
        let gated = false;
        for (let index = 0; ; index++) {
          const sentence = await next(index);
          if (stale()) return;
          if (sentence === null) break;
          playing = index;
          const madeAhead = !!ahead;
          const pending = ahead ?? synthesizeSentence(index);
          ahead = null;
          const frames = await pending;
          if (stale()) {
            void frames?.cancel(scope).catch(() => {});
            return;
          }
          if (!frames) { await unheard(false); if (!abort.signal.aborted) controller.close(); return; }
          if (!gated) {
            gated = true;
            let failed = false;
            if (gate) { try { await board.sent(scope); } catch { failed = true; } }
            if (failed || stale()) {
              void frames.cancel(scope).catch(() => {});
              if (failed && !abort.signal.aborted) controller.close();
              return;
            }
          }
          if (index + 1 < sentences.length) {
            ahead = synthesizeSentence(index + 1);
            // External (Node.js): attach a no-op catch handler so an eagerly started or raced promise rejecting before await does not trigger unhandledRejection.
            void ahead.catch(() => {});
          }
          const reader = frames.getReader();
          current = reader;
          let durationMs = 0;
          const alignment = new Map<string, voice.TimedString>();
          const expectedWords = speechWords(sentence);
          const spokenSentence = spokenSentences[index];
          const prefixes = expectedWords.map((_, i) => [
            speechKey(spokenSentence.slice(0, i + 1).join(" ")),
            speechKey(expectedWords.slice(0, i + 1).join(" ")),
          ]);
          const trim = new LeadTrim(delivery());
          let firstFrameAt: number | null = null;
          let leadLogged = false;
          const logLead = () => {
            if (leadLogged || trim.leadMs === null) return;
            leadLogged = true;
            const asked = requested.get(index);
            deliveryLog("voice lead", { sentence: index, leadMs: trim.leadMs, trimmedMs: trim.trimmedMs, allSilent: trim.allSilent,
              firstFrameMs: asked !== undefined && firstFrameAt !== null ? firstFrameAt - asked : null, madeAhead });
          };
          try {
            for (let ended = false; !ended;) {
              const { value: raw, done } = await reader.read();
              if (stale()) { void reader.cancel(scope).catch(() => {}); return; }
              if (!done && firstFrameAt === null) firstFrameAt = Date.now();
              ended = !!done;
              const out = done ? trim.end() : trim.push(raw);
              logLead();
              for (const frame of out) {
                const times = frame.userdata[USERDATA_TIMED_TRANSCRIPT] as voice.TimedString[] | undefined;
                let changed = false;
                for (const t of times ?? []) {
                  if (t.endTime === undefined || !Number.isFinite(t.endTime) || t.endTime <= 0) continue;
                  const key = JSON.stringify([t.startTime, t.endTime, speechKey(t.text)]);
                  if (!alignment.has(key)) { alignment.set(key, t); changed = true; }
                }
                if (changed) {
                  let aligned = "";
                  let matchedWords = 0;
                  const ordered = [...alignment.values()].sort((a, b) => (a.startTime ?? a.endTime!) - (b.startTime ?? b.endTime!) || a.endTime! - b.endTime!);
                  for (const t of ordered) {
                    aligned += ` ${t.text.trim()}`;
                    const heard = speechKey(aligned);
                    const before = matchedWords;
                    for (let n = matchedWords + 1; n <= expectedWords.length; n++) {
                      if (prefixes[n - 1].some(expected => expected && (heard === expected || heard.startsWith(`${expected} `)))) matchedWords = n;
                    }
                    if (matchedWords > before) {
                      await board.timing(scope, words + matchedWords, offsetMs + t.endTime! * 1000, "word");
                      if (stale()) { void reader.cancel(scope).catch(() => {}); return; }
                    }
                  }
                }
                if (times?.length) frame.userdata[USERDATA_TIMED_TRANSCRIPT] = times.map(t => voice.createTimedString({ ...t,
                  startTime: t.startTime === undefined ? undefined : t.startTime + offsetMs / 1000,
                  endTime: t.endTime === undefined ? undefined : t.endTime + offsetMs / 1000,
                }));
                durationMs += frame.samplesPerChannel / frame.sampleRate * 1000;
                frame.userdata[SPEECH_SCOPE_DATA] = scope;
                if (frame.samplesPerChannel > 0) heardAny = true;
                controller.enqueue(frame);
              }
            }
          } finally {
            reader.releaseLock();
            if (current === reader) current = null;
          }
          if (stale()) return;
          if (durationMs <= 0) {
            await unheard(false);
            if (!abort.signal.aborted) controller.close();
            return;
          }
          words += speechWords(sentence).length;
          offsetMs += durationMs;
          await board.timing(scope, words, offsetMs, "sentence");
          if (stale()) return;
        }
        if (!abort.signal.aborted) controller.close();
      } catch (e) {
        if (!abort.signal.aborted) {
          if (board.owns(scope)) {
            await unheard(true).catch(() => {});
            controller.error(e);
          } else controller.close();
        }
      } finally {
        retireAhead();
      }
    },
    async cancel() { abort.abort(); retireAhead(); await current?.cancel(scope).catch(() => {}); },
  });
}
