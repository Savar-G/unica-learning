import type { BoardReceiver, BoardRequest, BoardResponse, BoardTransport } from "@/lib/board-protocol";

export interface MemoryTransport extends BoardTransport {
  hold(): void;
  flush(): void;
  loseNextAnswer(type?: BoardRequest["type"]): void;
  delayNext(type?: BoardRequest["type"]): void;
  deliverDelayed(): BoardResponse[];
  cut(): void;
  readonly delivered: BoardRequest[];
  readonly maxInFlight: number;
  readonly largestAnswerBytes: number;
}

// External (LiveKit RPC): enforces a 15 KiB UTF-8 maximum payload size on RPC requests and responses.
const LIVEKIT_ANSWER_BYTES = 15 * 1024;

export function createMemoryTransport(receiver: Pick<BoardReceiver, "handle">, options: { maxAnswerBytes?: number } = {}): MemoryTransport {
  const maxAnswerBytes = options.maxAnswerBytes ?? LIVEKIT_ANSWER_BYTES;
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const delivered: BoardRequest[] = [];
  let held: (() => void)[] | null = null;
  const lose: (BoardRequest["type"] | "any")[] = [];
  const delay: (BoardRequest["type"] | "any")[] = [];
  const delayed: BoardRequest[] = [];
  let cut = false;
  let inFlight = 0;
  let maxInFlight = 0;
  let largestAnswerBytes = 0;

  return {
    call(request) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<BoardResponse>((resolve, reject) => {
        const deliver = () => {
          inFlight--;
          if (cut) return reject(new Error("The line is cut."));
          const req = wire(request);
          const late = delay.findIndex((t) => t === "any" || t === req.type);
          if (late >= 0) {
            delay.splice(late, 1);
            delayed.push(req);
            return reject(new Error("The request timed out."));
          }
          delivered.push(req);
          const text = JSON.stringify(receiver.handle(req));
          const bytes = new TextEncoder().encode(text).length;
          largestAnswerBytes = Math.max(largestAnswerBytes, bytes);
          if (bytes > maxAnswerBytes) return reject(new Error("The answer is larger than an RPC answer may be."));
          const answer = JSON.parse(text) as BoardResponse;
          const lost = lose.findIndex((t) => t === "any" || t === req.type);
          if (lost >= 0) {
            lose.splice(lost, 1);
            return reject(new Error("The answer was lost."));
          }
          resolve(answer);
        };
        if (held) held.push(deliver);
        else queueMicrotask(deliver);
      });
    },
    hold() {
      held ??= [];
    },
    flush() {
      const queue = held ?? [];
      held = null;
      for (const deliver of queue) deliver();
    },
    loseNextAnswer(type) {
      lose.push(type ?? "any");
    },
    delayNext(type) {
      delay.push(type ?? "any");
    },
    deliverDelayed() {
      return delayed.splice(0).map((req) => {
        delivered.push(req);
        return wire(receiver.handle(req));
      });
    },
    cut() {
      cut = true;
    },
    delivered,
    get maxInFlight() {
      return maxInFlight;
    },
    get largestAnswerBytes() {
      return largestAnswerBytes;
    },
  };
}
