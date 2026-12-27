import { parentPort } from "node:worker_threads";
import jsQR from "jsqr";
import type { QrReadRequest, QrReadReply } from "@/lib/scan-qr-read";

parentPort?.on("message", ({ id, data, width, height }: QrReadRequest) => {
  const reply: QrReadReply = { id, found: jsQR(data, width, height, { inversionAttempts: "attemptBoth" }) };
  parentPort?.postMessage(reply);
});
