import { replayAllowed } from "@/lib/sentry-scrub";

export interface ReplayHandle {
  startBuffering(): void;
  stop(options?: { flush?: boolean }): Promise<void>;
  flush(options?: { continueRecording?: boolean }): Promise<void>;
  getRecordingMode(): "session" | "buffer" | undefined;
}

export interface ReplayDeps {
  consented: () => boolean;
  subscribe: (onChange: () => void) => () => void;
  href: () => string;
  load: () => Promise<ReplayHandle>;
  random?: () => number;
}

export const REPLAY_ERROR_SAMPLE = 0.5;

export function replaySwitch(deps: ReplayDeps) {
  let replay: ReplayHandle | null = null;
  let loading: Promise<ReplayHandle> | null = null;
  let next: string | null = null;
  let blocked = false;
  let sending = false;

  const pageAllowed = () => {
    if (!replayAllowed(next ?? deps.href())) blocked = true;
    return !blocked;
  };
  const allowedNow = () => pageAllowed() && deps.consented();
  const halt = async () => { if (replay && replay.getRecordingMode() !== undefined) await replay.stop({ flush: false }); };

  async function check(nextHref?: string): Promise<void> {
    if (nextHref !== undefined) next = nextHref;
    if (!allowedNow()) return halt();
    if (!replay) {
      loading ??= deps.load();
      try { replay = await loading; } catch { loading = null; return; }
      if (!allowedNow()) return halt();
    }
    if (!sending && replay.getRecordingMode() === undefined) replay.startBuffering();
  }

  async function sendOnce(): Promise<void> {
    if (!replay || sending) return;
    sending = true;
    try {
      await replay.flush({ continueRecording: false });
      await replay.stop({ flush: false });
    } finally {
      sending = false;
    }
    await check();
  }

  return {
    check,
    start(): () => void {
      void check();
      return deps.subscribe(() => { void check(); });
    },
    // External (@sentry/replay): returning true from beforeErrorSampling switches buffered replay to continuous recording; return false and flush manually.
    onError(): boolean {
      if (allowedNow() && (deps.random ?? Math.random)() < REPLAY_ERROR_SAMPLE) setTimeout(() => { void sendOnce(); }, 0);
      return false;
    },
  };
}
