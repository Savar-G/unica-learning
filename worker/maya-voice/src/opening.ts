import { PAUSES, type Session } from "@/lib/maya";

const NOISE_MS = 6_000;
const NOISE_PAUSE_MS = 2_500;

export const childOpens = (session: Session): boolean => !!session.package && session.startedAt === null && session.conversational === true;

export class OpeningWait {
  private quietAt = 0;
  private noiseAt: number | null = null;
  constructor(private readonly now: () => number) {}

  joined() {
    this.quietAt = this.now();
    this.noiseAt = null;
  }

  sound() { this.noiseAt ??= this.now(); }

  soundEnded() { this.quietAt = this.now(); }

  words() { this.joined(); }

  leftMs() {
    const noisy = this.noiseAt !== null && this.quietAt - this.noiseAt >= NOISE_MS;
    return Math.max(0, this.quietAt + (noisy ? NOISE_PAUSE_MS : PAUSES.firstWordsMs) - this.now());
  }
}
