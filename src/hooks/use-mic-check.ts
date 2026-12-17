// The microphone check before a voice call (src/components/maya-voice-room.ts): asks for the microphone and shows how
// loud it hears. Shared by the admin test call and the child's desk.
import { useCallback, useEffect, useRef, useState } from "react";

export type MicState = "idle" | "asking" | "working" | "blocked" | "none" | "failed";

export function micError(e: unknown): MicState {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  return "failed";
}

/** The microphone check: asks for the microphone and shows how loud it hears, until stopped. */
export function useMicCheck() {
  const [state, setState] = useState<MicState>("idle");
  const [level, setLevel] = useState(0);
  const stop = useRef<(() => void) | null>(null);
  // Each check and each release takes a new number. A check whose permission answer comes after a release (the child
  // tapped "Not now" or left the page) stops the tracks it got and starts nothing.
  const generation = useRef(0);

  const check = useCallback(async () => {
    stop.current?.();
    const mine = ++generation.current;
    if (!navigator.mediaDevices?.getUserMedia) return setState("failed");
    setState("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (mine !== generation.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      audio.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let frame = 0;
      const read = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
        setLevel(Math.min(1, peak * 2.5));
        frame = requestAnimationFrame(read);
      };
      read();
      stop.current = () => {
        cancelAnimationFrame(frame);
        stream.getTracks().forEach((t) => t.stop());
        void audio.close();
        setLevel(0);
      };
      setState("working");
    } catch (e) {
      if (mine === generation.current) setState(micError(e));
    }
  }, []);

  const release = useCallback(() => {
    generation.current++;
    stop.current?.();
    stop.current = null;
  }, []);
  useEffect(() => release, [release]);
  return { state, level, check, release };
}
