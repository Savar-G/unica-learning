import { randomUUID } from "node:crypto";
import type { JobContext } from "@livekit/agents";
import { DisconnectReason, RoomEvent, RpcError, type RemoteParticipant } from "@livekit/rtc-node";
import { flushAiUsage } from "@/lib/ai-usage";
import { createBoardSender } from "@/lib/board-protocol";
import { boardRpcTransport } from "@/lib/board-rpc";
import { createBoardSpeech } from "@/lib/board-speech";
import type { VoiceCall } from "@/lib/maya-call";
import { liveInstructions, LIVE_VOICE } from "@/lib/maya-live";
import { liveReader } from "@/lib/maya-live-ai";
import { liveNumbers } from "@/lib/maya-live-report";
import { liveMathReviewer } from "@/lib/maya-live-math";
import type { ProvidersResult, VoiceCallFacts } from "@/lib/maya-voice";
import { monitorProduct } from "@/lib/product-monitoring";
import type { CallUpdate } from "./agent";
import { presenceOf, waitForChild } from "./child-wait";
import { LiveCallRun } from "./live";
import { liveVoice } from "./live-mouth";
import { livekitService, type LiveService } from "./live-service";
import { keepWordsOutOfLogs } from "./log-privacy";
import { makeProviders } from "./providers";

const CANCEL_POLL_MS = 5000;
const log = (...a: unknown[]) => console.log("[maya live]", ...a);

export const NOT_SET_UP = "the live voice is not set up";

export async function endLiveCall(call: VoiceCall, monitoring: { flush(): Promise<unknown> }): Promise<void> {
  log(NOT_SET_UP, call.id);
  monitorProduct("maya.voice_provider_failed", { callId: call.id, mode: "voice" });
  try {
    await call.end({ detail: NOT_SET_UP });
    await call.kept?.();
  } finally { await Promise.all([flushAiUsage(), monitoring.flush()]); }
}

export async function runLiveCall({ ctx, call, providers, facts, identity, monitoring, cancelled, practice }: {
  ctx: JobContext;
  call: VoiceCall;
  providers: Extract<ProvidersResult, { ok: true }>;
  facts: VoiceCallFacts;
  identity: string;
  monitoring: { flush(): Promise<unknown> };
  cancelled(): Promise<boolean>;
  practice?: LiveService;
}): Promise<void> {
  if (!call.live || providers.voice.provider !== "inference") throw new Error(NOT_SET_UP);
  keepWordsOutOfLogs();
  let owned = false;
  let run: LiveCallRun | null = null;
  try {
    const { apiKey, apiSecret } = providers.voice;
    const service = practice ?? livekitService({ apiKey, apiSecret });
    const { tts } = await makeProviders({ speechToText: { provider: "fake" }, voice: providers.voice });
    const { session, agent, mouth, listen } = liveVoice({ model: service.voice(LIVE_VOICE), instructions: liveInstructions(call.live.session), tts });
    const local = ctx.room.localParticipant!;
    const encoder = new TextEncoder();
    const notify = (update: CallUpdate) => {
      local.publishData(encoder.encode(JSON.stringify(update)), { reliable: true, topic: "maya.call", destination_identities: [identity] }).catch(() => {});
    };
    const sender = createBoardSender({ sessionId: call.id, senderId: randomUUID(), snapshot: call.boardSnapshot, transport: boardRpcTransport(local, identity, randomUUID) });
    const board = createBoardSpeech({ sender, now: () => Date.now(), observe: (snapshot, redrawing) => call.observeBoard(snapshot, redrawing) });
    const active = run = new LiveCallRun(call, {
      mouth, board, notify, reader: liveReader(service.checks), checker: liveMathReviewer(service.math),
      onEvent: (kind, detail) => log("event", { callId: call.id, kind, ...detail }),
      closed: async () => {
        if (call.live) log("report", { callId: call.id, ...liveNumbers(call.live.trace()), seconds: Math.round(call.live.session.outcome?.seconds ?? 0) });
        await monitoring.flush();
        await ctx.shutdown("call ended");
      },
    });
    listen(active);
    let on = false;
    local.registerRpcMethod("maya.hang_up", async (data) => {
      if (data.callerIdentity !== identity) throw new RpcError(1403, "not this call's child");
      void active.hangUp();
      return "ok";
    });
    ctx.room.on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
      if (on && p.identity === identity) void active.childLeft(p.disconnectReason === DisconnectReason.CLIENT_INITIATED ? "hang_up" : "dropped");
    });
    const back = (p: RemoteParticipant) => { if (on && presenceOf(ctx.room, facts, p) === "here") void active.childJoined(); };
    ctx.room.on(RoomEvent.ParticipantConnected, back);
    ctx.room.on(RoomEvent.TrackPublished, (_publication, p: RemoteParticipant) => back(p));
    ctx.room.on(RoomEvent.TrackSubscribed, (_track, _publication, p: RemoteParticipant) => back(p));

    if (!(await active.reserve())) { owned = true; return void await active.done; }
    await session.start({ agent, room: ctx.room, inputOptions: { participantIdentity: identity, textEnabled: false, closeOnDisconnect: false }, record: false });
    tts.prewarm();
    await local.setAttributes({ "maya.speech": "live", "maya.segment": String(active.segment) });
    let poll: ReturnType<typeof setInterval> | null = null;
    const gone = new Promise<"cancelled">((resolve) => {
      poll = setInterval(() => void cancelled().then((yes) => { if (yes) resolve("cancelled"); }, () => {}), CANCEL_POLL_MS);
    });
    const outcome = await Promise.race([waitForChild(ctx.room, facts, { log: (message) => log(message, call.id) }), gone]).finally(() => { if (poll !== null) clearInterval(poll); });
    if (outcome === "cancelled" || !outcome.child) {
      const why = outcome === "cancelled" ? "the call ended before the child's microphone" : outcome.why === "no_join" ? "the child did not join" : "the child joined but never turned on the microphone";
      log(why, call.id);
      owned = true;
      await active.standDown();
      return ctx.shutdown(why);
    }
    owned = true;
    ctx.addShutdownCallback(async () => { try { await active.workerShutdown(); } finally { await Promise.all([flushAiUsage(), monitoring.flush()]); } });
    session.on("close" as never, (() => { if (!active.done) { monitorProduct("maya.voice_provider_failed", { callId: call.id, mode: "voice" }); void active.finish({ detail: "the voice session closed unexpectedly" }); } }) as never);
    const joined = active.agentJoined();
    on = true;
    const here = ctx.room.remoteParticipants.get(identity);
    await Promise.all([joined, here && presenceOf(ctx.room, facts, here) === "here" ? active.childJoined() : null]);
    if (active.done) await active.done;
  } catch (error) {
    if (!owned) {
      await run?.standDown().catch(() => {});
      await call.release?.().catch(() => {});
    }
    throw error;
  }
}
