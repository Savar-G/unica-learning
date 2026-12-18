import { ReadableStream } from "node:stream/web";
import { initializeLogger, voice, type llm } from "@livekit/agents";
import type { TextOutput, TextSession } from "@/lib/maya-text";

let logger = false;

export interface LivekitTextSession {
  open(): Promise<{ output: TextOutput; carried: string | null }>;
  say(text: string): Promise<{ output: TextOutput; carried: string | null }>;
  close(): Promise<void>;
}

const userTexts = (ctx: llm.ChatContext) =>
  ctx.items.flatMap((i) => (i.type === "message" && i.role === "user" ? [i.textContent ?? ""] : []));

class MayaTextAgent extends voice.Agent {
  last: TextOutput | null = null;
  private seen = 0;
  constructor(private readonly text: TextSession) {
    super({ instructions: "Maya's words come from the text adapter, not from these instructions." });
  }
  override async llmNode(...[chatCtx]: Parameters<voice.Agent["llmNode"]>): ReturnType<voice.Agent["llmNode"]> {
    const users = userTexts(chatCtx);
    const fresh = users.slice(this.seen);
    this.seen = users.length;
    const output = fresh.length === 0 ? await this.text.start() : await this.text.child(fresh.join("\n"));
    this.last = output;
    const said = output.say.join(" ");
    if (!said) {
      // External (LiveKit Agents): in AgentSession.run() test mode, yielding no reply hangs forever and rejects later turns, requiring a single-space sentinel.
      return new ReadableStream<string>({ start(controller) { controller.enqueue(" "); controller.close(); } });
    }
    return new ReadableStream<string>({
      start(controller) {
        controller.enqueue(said);
        controller.close();
      },
    });
  }
}

export async function livekitTextSession(text: TextSession): Promise<LivekitTextSession> {
  if (!logger) {
    initializeLogger({ pretty: false, level: "error" });
    logger = true;
  }
  const agent = new MayaTextAgent(text);
  // External (LiveKit Agents): AgentSession requires a non-null llm instance even when llmNode overrides it completely.
  const session = new voice.AgentSession({ llm: new voice.testing.FakeLLM([]) });
  let carried: string | null = null;
  session.on(voice.AgentSessionEventTypes.ConversationItemAdded, (ev) => {
    if (ev.item.type === "message" && ev.item.role === "assistant") carried = ev.item.textContent ?? null;
  });
  await session.start({ agent });
  const take = () => {
    const out = { output: agent.last ?? { say: [], board: [], ended: null, safetyMessage: null }, carried: carried?.trim() ? carried : null };
    agent.last = null;
    carried = null;
    return out;
  };
  return {
    async open() {
      await session.generateReply().waitForPlayout();
      return take();
    },
    async say(childText) {
      await session.run({ userInput: childText }).wait();
      return take();
    },
    close: () => session.close(),
  };
}
