export const UPLOAD_SLOTS = 2;

export const UPLOAD_TIMEOUT_MS = 90_000;
export const REQUEST_TIMEOUT_MS = 20_000;

const RETRY_BYTES = 7_000_000;
const RETRY_PHOTOS = 4;
const RETRY_MS = 120_000;

type QueuedPhoto = { key: string; file: File; smaller?: boolean };
type RetryPhoto = { file: File; smaller: boolean; blob: Blob; until: number; timer: ReturnType<typeof setTimeout> };

const samePhoto = (upload: QueuedPhoto, photo: RetryPhoto) => upload.file === photo.file && Boolean(upload.smaller) === photo.smaller;

export class ScanRetryPhotos {
  private readonly photos = new Map<string, RetryPhoto>();

  private drop(key: string) {
    const photo = this.photos.get(key);
    if (!photo) return;
    clearTimeout(photo.timer);
    this.photos.delete(key);
    return photo;
  }

  prune(queue: readonly QueuedPhoto[]) {
    for (const [key, photo] of this.photos) {
      if (!queue.some((u) => u.key === key && samePhoto(u, photo))) this.drop(key);
    }
  }

  take(upload: QueuedPhoto) {
    const photo = this.drop(upload.key);
    if (photo && samePhoto(upload, photo) && photo.until > Date.now()) {
      return { blob: photo.blob, until: photo.until };
    }
  }

  keep({ key, file, smaller }: QueuedPhoto, blob: Blob, until = Date.now() + RETRY_MS) {
    this.drop(key);
    const remaining = until - Date.now();
    if (remaining <= 0 || this.photos.size >= RETRY_PHOTOS) return;
    let bytes = blob.size;
    for (const photo of this.photos.values()) bytes += photo.blob.size;
    if (bytes > RETRY_BYTES) return;
    const timer = setTimeout(() => this.drop(key), remaining);
    this.photos.set(key, { file, smaller: Boolean(smaller), blob, until, timer });
  }
}

const QUICK_TRIES = 20;
const QUICK_MS = 1_500;
const HELD_MS = [5_000, 10_000, 15_000] as const;

export function busyWait(tries: number): { delayMs: number; held: boolean } {
  if (tries < QUICK_TRIES) return { delayMs: QUICK_MS, held: false };
  return { delayMs: HELD_MS[Math.min(tries - QUICK_TRIES, HELD_MS.length - 1)], held: true };
}

const FREQUENCY_MS = 30_000;

export const waitsForRoom = (code: string) => code === "busy" || code === "frequency";

export function roomWait(code: string, tries: number): { delayMs: number; held: boolean } {
  return code === "frequency" ? { delayMs: FREQUENCY_MS, held: true } : busyWait(tries);
}

export function nextUploads(uploads: readonly { key: string; status: string }[], running: ReadonlySet<string>, slots = UPLOAD_SLOTS): string[] {
  const free = slots - [...running].filter((key) => uploads.some((u) => u.key === key)).length;
  if (free <= 0) return [];
  return uploads.filter((u) => u.status === "waiting" && !running.has(u.key)).slice(0, free).map((u) => u.key);
}
