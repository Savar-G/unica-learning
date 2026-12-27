import { Worker } from "node:worker_threads";
import jsQR, { type QRCode } from "jsqr";

export interface QrReadRequest { id: number; data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
export interface QrReadReply { id: number; found: QRCode | null }

export const readQrHere = (data: Uint8Array, width: number, height: number) =>
  jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: "attemptBoth" });

interface Waiting { resolve: (found: QRCode | null) => void; reject: (error: Error) => void }
interface Reader { worker: Worker; waiting: Map<number, Waiting> }

let reader: Reader | null = null, lastId = 0;

function openReader(): Reader {
  const opened: Reader = { worker: new Worker(new URL("./scan-qr-worker.ts", import.meta.url)), waiting: new Map() };
  const { worker, waiting } = opened;
  const close = (error: Error) => {
    if (reader === opened) reader = null;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  worker.on("message", ({ id, found }: QrReadReply) => {
    waiting.get(id)?.resolve(found);
    waiting.delete(id);
    if (!waiting.size) worker.unref();
  });
  worker.on("error", close);
  worker.on("exit", (code) => close(new Error(`QR reader stopped (${code})`)));
  return opened;
}

export async function readQrInWorker(data: Uint8Array, width: number, height: number): Promise<QRCode | null> {
  try {
    return await new Promise<QRCode | null>((resolve, reject) => {
      const { worker, waiting } = reader ??= openReader();
      const request: QrReadRequest = { id: ++lastId, data: new Uint8ClampedArray(data), width, height };
      waiting.set(request.id, { resolve, reject });
      worker.ref();
      worker.postMessage(request, [request.data.buffer]);
    });
  } catch (error) {
    console.warn(`QR reader worker failed, reading here: ${error instanceof Error ? error.message : error}`);
    return readQrHere(data, width, height);
  }
}
