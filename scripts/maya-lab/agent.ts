import { fileURLToPath } from "node:url";
import { TransformStream } from "node:stream/web";
import { cli, defineAgent, inference, ServerOptions, voice, type JobContext } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import { LessonRoom } from "./lesson-room";
import { problems, type Problem } from "./shared";
import { lessonModel, teach, tutoring } from "./voice";

type Live = ReturnType<inference.DuplexModel["session"]>;

export function listenIn(session: Live, room: LessonRoom) {
  const push = session.pushAudio.bind(session);
  session.pushAudio = (frame: AudioFrame) => {
    room.audio(frame.data, true, frame.sampleRate);
    push(frame);
  };
  const audioStream = session.audioStream.pipeThrough(
    new TransformStream({
      transform(value, out) {
        if (room.hushed) value.frame.data.fill(0);
        else room.audio(value.frame.data, false);
        out.enqueue(value);
      },
    }),
  );
  Object.defineProperty(session, "audioStream", { value: audioStream });
}

class Maya extends voice.Agent {
  constructor(room: LessonRoom, signal: AbortSignal, fail: (message: string) => void) {
    const { LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = process.env;
    if (!apiKey || !apiSecret) throw Error("Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET.");
    const keys = { apiKey, apiSecret };
    const model = lessonModel(keys);
    const open = model.session.bind(model);
    model.session = () => {
      const session = open();
      teach(session, keys, room, {
        signal,
        fail,
        send: (type, text) => {
          if (type === "timing" || type === "visual") console.log("[maya lab]", type, text ?? "");
        },
      });
      listenIn(session, room);
      return session;
    };
    super({ instructions: tutoring(room.state, room.style), llm: model });
  }
}

export function readSetup(data: Record<string, unknown>) {
  const { problem = "subtract-52-28", trade = false } = data;
  if (typeof problem !== "string" || !Object.hasOwn(problems, problem)) throw Error("Unknown problem in userdata.");
  return { problem: problem as Problem, trade: trade === true };
}

export default defineAgent({
  entry: async (ctx: JobContext) => {
    await ctx.connect();
    const { problem, trade } = readSetup(ctx.simulationContext()?.userdata() ?? { problem: process.env.MAYA_PROBLEM });
    const ended = new AbortController();
    const room = new LessonRoom(problem, () => {});
    room.onVisual = () => {};
    if (trade) room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
    const session = new voice.AgentSession({});
    const ticker = setInterval(() => room.tick(), 100);
    ctx.addShutdownCallback(async () => {
      clearInterval(ticker);
      ended.abort();
    });
    await session.start({
      agent: new Maya(room, ended.signal, (message) => {
        console.error("[maya lab]", message);
        ctx.shutdown(message);
      }),
      room: ctx.room,
    });
  },
});

if (process.argv[1] === fileURLToPath(import.meta.url))
  cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url), agentName: "maya-lab-local" }));
