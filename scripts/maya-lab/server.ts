import { readPrior } from "./memory";
import { isStyle } from "./visuals";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { isBackend, limit, problems, selection, trials } from "./shared";
import { boardMessage, LessonRoom } from "./lesson-room";
import { resumeLesson } from "./lesson";
import { connect, type Call } from "./voice";

export function start(offline: boolean, client: string, port = offline ? 4611 : 4610) {
  const { LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = process.env;
  const keys = !offline && apiKey && apiSecret ? { apiKey, apiSecret } : null;
  if (!offline && !keys)
    throw Error("Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET or use --offline for the control demo.");
  const host = "127.0.0.1";
  let address: string;
  let origin: string;
  const files = new Map<string, [string, Buffer | string]>([
    [
      "/",
      ["text/html", readFileSync("scripts/maya-lab/index.html", "utf8").replace("MODE", offline ? "offline" : "live")],
    ],
    ["/client.js", ["text/javascript", client]],
    ["/mic.js", ["text/javascript", readFileSync("scripts/maya-lab/mic.js")]],
    ["/board.css", ["text/css", readFileSync("scripts/maya-lab/board.css")]],
    ["/lab.css", ["text/css", readFileSync("scripts/maya-lab/lab.css")]],
    ["/warm.css", ["text/css", readFileSync("src/ds/styles/warm.css")]],
    ["/geist.woff2", ["font/woff2", readFileSync("src/ds/fonts/Geist.woff2")]],
    ["/maya.webp", ["image/webp", readFileSync("public/desk/maya.webp")]],
  ]);
  const server = createServer((req, res) => {
    const file = files.get(req.url === "/voices" || req.url === "/lesson" ? "/" : (req.url ?? ""));
    if (req.method !== "GET" || req.headers.host !== address || !file) return res.writeHead(404).end();
    res
      .writeHead(200, {
        "Content-Type": file[0],
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Permissions-Policy": "microphone=(self), camera=()",
        "Content-Security-Policy":
          "default-src 'self'; connect-src 'self' ws://" +
          address +
          "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      })
      .end(file[1]);
  });
  const hub = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on("upgrade", (req, socket, head) => {
    if (req.headers.origin !== origin || req.headers.host !== address || req.url !== "/call") return socket.destroy();
    hub.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => ws.terminate());
      if (hub.clients.size > 1) return ws.close(1013, "Another call is open. End it before starting this one.");
      const lifetime = new AbortController();
      let room: LessonRoom | undefined;
      let ticker: ReturnType<typeof setInterval> | undefined;
      let push: ((pcm: Int16Array) => void) | undefined;
      let timer = setTimeout(() => call.fail("Connection timed out. Try again."), 20000);
      const stop = () => {
        clearTimeout(timer);
        clearInterval(ticker);
        lifetime.abort();
      };
      const call: Call = {
        signal: lifetime.signal,
        send(type, text = "") {
          if (type === "ready" && room && !ticker && !lifetime.signal.aborted) {
            const lesson = room;
            text = JSON.stringify(lesson.state);
            lesson.receive({ kind: "activity" });
            ticker = setInterval(() => lesson.tick(), 100);
          }
          if (ws.readyState === WebSocket.OPEN && !lifetime.signal.aborted) ws.send(JSON.stringify({ type, text }));
        },
        audio(frame) {
          if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) return;
          if (ws.bufferedAmount > 1024 * 1024) return call.fail("Playback stalled. Try again.");
          room?.audio(frame.data, false);
          const packet = Buffer.allocUnsafe(4 + frame.data.byteLength);
          packet.writeUInt32LE(frame.sampleRate);
          packet.set(new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength), 4);
          ws.send(packet);
        },
        fail(message) {
          if (lifetime.signal.aborted) return;
          call.send("error", message);
          stop();
          ws.close();
        },
      };
      ws.on("close", stop);
      ws.on("message", (raw, binary) => {
        if (lifetime.signal.aborted) return;
        try {
          if (!Buffer.isBuffer(raw)) return call.fail("Invalid message.");
          if (push) {
            if (!binary && room) {
              const event = boardMessage(JSON.parse(raw.toString()));
              if (!event || !ticker) return call.fail("Invalid board message.");
              room.receive(event);
              if (event.kind === "move") call.send("ack");
              return;
            }
            if (!binary || raw.length !== 960) return call.fail("Invalid microphone frame.");
            const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
            room?.audio(pcm, true);
            return push(pcm);
          }
          const request = binary ? null : JSON.parse(raw.toString());
          const choice = selection(request);
          if (!choice || (keys && request.creditsChecked !== true))
            return call.fail("Choose a version and check your credits.");
          clearTimeout(timer);
          timer = setTimeout(() => {
            call.send("finished", "Time’s up");
            stop();
            ws.close();
          }, limit * 1000);
          if (request.lesson === true) {
            if (choice.trial !== "sol") return call.fail("Lessons use Sol.");
            const progress = resumeLesson(choice.problem, request.progress);
            if (!progress) return call.fail("Could not resume this board. Your work is still here.");
            room = new LessonRoom(choice.problem, (state) => call.send("board", JSON.stringify(state)));
            room.state = progress;
            if (request.prior !== undefined) {
              const prior = readPrior(request.prior);
              if (!prior) return call.fail("Invalid practice summary.");
              room.history.prior = prior;
            }
            if (request.style !== undefined && !isStyle(request.style)) return call.fail("Choose a valid board.");
            room.style = request.style ?? "adaptive";
            const lesson = room;
            room.onVisual = (action) =>
              call.send("visual", JSON.stringify({ action, revision: lesson.state.revision }));
          }
          if (keys) {
            push = connect(keys, choice.trial, choice.problem, call, room);
          } else {
            if (room) {
              push = () => {};
              call.send("ready");
              return;
            }
            let frames = 0;
            call.send("ready");
            push = () => {
              if (isBackend(choice.trial)) {
                if (frames === 3) call.send("reasoning");
                if (frames === 20) call.send("reasoned", "340");
              }
              if (++frames === 8)
                call.send(
                  "maya",
                  "Control demo · " + trials[choice.trial].label + " · " + problems[choice.problem].label,
                );
            };
          }
        } catch {
          call.fail("Could not run this call. Check the audio setup and LiveKit access.");
        }
      });
    });
  });
  server.listen(port, host, () => {
    const bound = server.address();
    if (!bound || typeof bound === "string") throw Error("Could not bind lab server");
    address = host + ":" + bound.port;
    origin = "http://" + address;
    if (port) console.log("Maya " + (offline ? "offline controls" : "LiveKit lab") + " at " + origin);
  });
  return server;
}
