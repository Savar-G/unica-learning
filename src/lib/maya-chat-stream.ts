import type { Batch } from "@/lib/board";
import type { ChatReply } from "@/lib/maya-chat";

export const CHAT_STREAM_TYPE = "application/x-ndjson";
export const MAX_STREAM_SENTENCES = 64;
export const MAX_STREAM_TEXT = 2_000;
export const MAX_STREAM_BATCHES = 2;
export const MAX_STREAM_BOARD_BYTES = 20_000;

export type ChatStreamEvent =
  | { type: "say"; index: number; text: string; board?: Batch[] }
  | { type: "final"; reply: ChatReply }
  | { type: "error"; error: "unavailable" };

export type ChatRun = { reply: ChatReply } | { failed: unknown } | { stream: ReadableStream<Uint8Array> };

export async function chatStream(run: (say: { part(sentence: string, index: number, board?: Batch[]): void }) => Promise<ChatReply>, keep: (work: Promise<unknown>) => void = () => {}): Promise<ChatRun> {
  const queued: ChatStreamEvent[] = [];
  let sink: ((event: ChatStreamEvent) => void) | null = null;
  let begin!: () => void;
  const started = new Promise<"started">((resolve) => { begin = () => resolve("started"); });
  const part = (sentence: string, index: number, board?: Batch[]) => {
    if (typeof sentence !== "string" || !Number.isSafeInteger(index) || index < 0 || index >= MAX_STREAM_SENTENCES || sentence.length > MAX_STREAM_TEXT) return;
    const drawn = board?.length && readBoard(board) ? { board: structuredClone(board) } : {};
    const event: ChatStreamEvent = { type: "say", index, text: sentence, ...drawn };
    if (sink) sink(event);
    else { queued.push(event); begin(); }
  };
  const settled: Promise<{ reply: ChatReply } | { failed: unknown }> = Promise.resolve().then(() => run({ part })).then((reply) => ({ reply }), (failed: unknown) => ({ failed }));
  const first = await Promise.race([started, settled]);
  if (first !== "started") return first;
  keep(settled);
  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ChatStreamEvent) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { open = false; }
      };
      for (const event of queued.splice(0)) send(event);
      sink = send;
      void settled.then((end) => {
        sink = null;
        send("reply" in end ? { type: "final", reply: end.reply } : { type: "error", error: "unavailable" });
        if (!open) return;
        open = false;
        try { controller.close(); } catch { }
      });
    },
    cancel() { open = false; sink = null; },
  });
  return { stream };
}

export const isChatStream = (res: Response): boolean => (res.headers.get("content-type") ?? "").split(";")[0].trim() === CHAT_STREAM_TYPE;

function readBoard(value: unknown): Batch[] | null {
  if (!Array.isArray(value) || value.length > MAX_STREAM_BATCHES || JSON.stringify(value).length > MAX_STREAM_BOARD_BYTES) return null;
  const ok = value.every((b) => typeof b === "object" && b !== null && typeof (b as Batch).transactionId === "string" && Array.isArray((b as Batch).commands) &&
    ((b as Batch).after === undefined || (Array.isArray((b as Batch).after) && (b as Batch).after!.every((x) => typeof x === "string"))));
  return ok ? (value as Batch[]) : null;
}

export function readChatEvent(line: string): ChatStreamEvent | null {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  if (typeof value !== "object" || value === null) return null;
  const e = value as Record<string, unknown>;
  if (e.type === "say") {
    const board = e.board === undefined ? undefined : readBoard(e.board);
    if (board === null) return null;
    return Number.isSafeInteger(e.index) && (e.index as number) >= 0 && (e.index as number) < MAX_STREAM_SENTENCES && typeof e.text === "string" && e.text.length <= MAX_STREAM_TEXT
      ? { type: "say", index: e.index as number, text: e.text, ...(board?.length ? { board } : {}) } : null;
  }
  if (e.type === "final") return typeof e.reply === "object" && e.reply !== null && typeof (e.reply as { usage?: unknown }).usage === "object" ? { type: "final", reply: e.reply as ChatReply } : null;
  if (e.type === "error") return { type: "error", error: "unavailable" };
  return null;
}

export async function readChatStream(body: ReadableStream<Uint8Array>, onSay: (index: number, text: string, board: Batch[]) => void): Promise<ChatReply> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n");
    while (cut >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      cut = buffer.indexOf("\n");
      if (!line) continue;
      const event = readChatEvent(line);
      if (!event || event.type === "error") { void reader.cancel().catch(() => {}); throw Error("the chat stream failed"); }
      if (event.type === "final") { void reader.cancel().catch(() => {}); return event.reply; }
      onSay(event.index, event.text, event.board ?? []);
    }
    if (done) throw Error("the chat stream ended without its reply");
  }
}
