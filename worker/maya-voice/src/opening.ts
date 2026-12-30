import { PAUSES, type Session } from "@/lib/maya";

export const AFTER_SOUND_MS = 4_000;
const NOISE_MS = 6_000;
const NOISE_PAUSE_MS = 2_500;

export const childOpens = (session: Session): boolean => !!session.package && session.startedAt === null && session.conversational === true;

export class OpeningWait {
  private quietAt = 0;
  private noiseAt: number | null = null;
  private heard = false;
  constructor(private readonly now: () => number) {}

  joined() {
    this.quietAt = this.now();
    this.noiseAt = null;
    this.heard = false;
  }

  sound() {
    this.heard = true;
    this.noiseAt ??= this.now();
  }

  soundEnded() {
    this.heard = true;
    this.quietAt = this.now();
  }

  words() {
    this.quietAt = this.now();
    this.noiseAt = null;
    this.heard = true;
  }

  leftMs() {
    const noisy = this.noiseAt !== null && this.quietAt - this.noiseAt >= NOISE_MS;
    const waitMs = !this.heard ? PAUSES.firstWordsMs : noisy ? NOISE_PAUSE_MS : AFTER_SOUND_MS;
    return Math.max(0, this.quietAt + waitMs - this.now());
  }
}
