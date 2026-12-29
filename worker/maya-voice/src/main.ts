import { randomUUID } from "node:crypto";
import { flushAiUsage } from "@/lib/ai-usage";
import { createBoardSender } from "@/lib/board-protocol";
import { boardRpcTransport } from "@/lib/board-rpc";
import { createBoardSpeech, cueReport, type CueMeasurement } from "@/lib/board-speech";
import { fileURLToPath } from "node:url";
import { cli, defineAgent, ServerOptions, voice, type JobContext } from "@livekit/agents";
import { DisconnectReason, RoomEvent, RpcError, type RemoteParticipant } from "@livekit/rtc-node";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { callSeams } from "@/lib/maya-call-seams";
import { mayaCalls, type CallRecord } from "@/lib/maya-call";
import { KEEP_TRYING_MS } from "@/lib/maya-call-keep";
import { mayaCallStore } from "@/lib/maya-call-store";
import { asksWordTimings, callKeyterms, callOfRoom, childIdentity, engineBegun, turnSilences, VOICE_AGENT_NAME, voiceEngine, voiceProviders, type TurnSilence, type VoiceCallFacts } from "@/lib/maya-voice";
import { VoiceCallRun, voiceSession, type CallUpdate } from "./agent";
import { CallTelemetry, markedFetch, telemetry, setTelemetry } from "./telemetry";
import { presenceOf, waitForChild } from "./child-wait";
import { voiceTurnReport, type VoiceTurnSample } from "./turn-timing";
import { makeProviders } from "./providers";
import { configureDelivery } from "./voice-delivery";
import { referenceJob, referenceRoomName } from "@/lib/maya-workbook-speech";
import { runWorkbookReference } from "./workbook-reference";
import { monitoredVoiceJob } from "./monitoring";
import { endLiveCall, NOT_SET_UP, runLiveCall } from "./live-job";
import { keepWordsOutOfLogs } from "./log-privacy";
import { LIVE_CHECK_MODEL } from "@/lib/maya-live-ai";
import { LIVE_MODEL, LIVE_VOICE, liveReady } from "@/lib/maya-live";
import { monitorProduct } from "@/lib/product-monitoring";

const log = (...a: unknown[]) => console.log("[maya voice]", ...a);

const CANCEL_POLL_MS = 5000;
// External (LiveKit Agents 1.9.5): a stopping job is killed after 60 s unless told otherwise. A safety flag may need two minutes to reach a storage that is down.
const SHUTDOWN_MS = KEEP_TRYING_MS + 120_000;

function database() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set");
  const timed: typeof fetch = async (input, init) => {
    const at = Date.now();
    const response = await fetch(input, init);
    const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname.replace("/rest/v1/", "");
    log("db", init?.method ?? "GET", path, response.status, Date.now() - at);
    return response;
  };
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false }, ...(process.env.MAYA_DB_TIMING === "on" ? { global: { fetch: timed } } : {}) });
}

export default defineAgent({
  entry: (ctx: JobContext) => monitoredVoiceJob(ctx, async (monitoring) => {
    keepWordsOutOfLogs();
    process.env.AI_USAGE_CONTEXT = "production";
    const jobAt = Date.now();
    globalThis.fetch = markedFetch(globalThis.fetch);
    let selection = null;
    try { selection = referenceJob(JSON.parse(ctx.job.metadata || "{}").reference); } catch { }
    if (selection) {
      if (ctx.job.room?.name !== referenceRoomName(selection.id)) return ctx.shutdown("wrong reference room");
      return runWorkbookReference(ctx, selection, database());
    }
    const callId = (() => {
      try {
        return (JSON.parse(ctx.job.metadata || "{}") as { callId?: unknown }).callId;
      } catch {
        return null;
      }
    })();
    const roomName = ctx.job.room?.name ?? "";
    if (typeof callId !== "string" || callOfRoom(roomName) !== callId) {
      log("refused a job whose room is not its call's");
      return ctx.shutdown("not a call room");
    }
    configureDelivery({ callId });
    setTelemetry(new CallTelemetry({ callId, scopeId: ctx.job.id }));
    const providers = voiceProviders(process.env);
    if (!providers.ok) {
      monitorProduct("maya.worker_failed", { callId, step: "voice" });
      log("the speech-to-text or voice is not set up:", providers.problems.join("; "));
      const flagged = (async () => mayaCalls(callSeams(database())).flagUnread(callId))().catch(() => monitorProduct("maya.recovery_failed", { callId, step: "safety" }));
      ctx.addShutdownCallback(() => flagged.then(() => monitoring.flush()));
      await flagged;
      return ctx.shutdown("providers not set up");
    }
    const db = database();
    const store = mayaCallStore(db);
    const connecting = ctx.connect();
    connecting.catch(() => {});
    const record = await store.get(callId);
    if (!record || record.mode !== "voice" || record.status !== "live") {
      await connecting.catch(() => {});
      log("no live voice call", callId);
      return ctx.shutdown("no live voice call");
    }
    const facts: VoiceCallFacts = { id: record.id, parentId: record.parentId, childId: record.childId, mode: record.mode, status: record.status };

    const childName = db.from("children").select("first_name").eq("id", record.childId).eq("parent_id", record.parentId).maybeSingle()
      .then(({ data }) => data?.first_name?.trim() || null, () => null) as Promise<string | null>;
    const identity = childIdentity(record.childId);
    let childAt = Date.now();
    const marks: Record<string, number> = {};
    const mark = (name: string) => { marks[name] = Date.now() - childAt; };
    const calls = mayaCalls(callSeams(db, { warmZone: record.kind === "family" ? record.parentId : undefined }));
    const fitsLive = providers.voice.provider === "inference";
    const engineOf = (seen: CallRecord) => engineBegun(seen) ?? (seen.live && liveReady(seen.live.text.session) ? voiceEngine(process.env, providers.voice) : "classic");
    const expected = engineOf(record);
    const prebuiltLive = expected === "live" && fitsLive ? makeProviders({ speechToText: { provider: "fake" }, voice: providers.voice }) : null;
    prebuiltLive?.catch(() => {});
    const prebuiltClassic = expected === "classic" && record.live ? makeProviders(providers, { keyterms: callKeyterms(record.live.text.session.package) }) : null;
    prebuiltClassic?.catch(() => {});
    const open = (seen: CallRecord) => engineOf(seen) === "live"
      ? calls.openVoice(callId, { speechToText: LIVE_MODEL, voice: `${LIVE_MODEL}/${LIVE_VOICE}` }, childName, { voice: LIVE_VOICE, checker: LIVE_CHECK_MODEL }, seen, !fitsLive)
      : calls.openVoice(callId, providers.ids, childName, undefined, seen);
    const opening = open(record).then(async (first) => {
      const now = !first.ok && first.error === "other_engine" ? await store.get(callId) : null;
      const resolved = now ? await open(now) : first;
      if (fitsLive && resolved.ok && resolved.call.live) void resolved.call.meter().catch(() => {});
      return resolved;
    });
    const ending = fitsLive ? null : opening.then((o) => (o.ok && o.call.live ? endLiveCall(o.call, monitoring) : undefined));
    if (ending) ctx.addShutdownCallback(() => ending);
    let opened: Awaited<typeof opening>;
    try {
      [opened] = await Promise.all([opening, connecting, ending]);
    } catch (error) {
      const o = await opening.catch(() => null);
      if (fitsLive && o?.ok && o.call.live) await o.call.release?.().catch(() => {});
      throw error;
    }
    if (!opened.ok) {
      log("the call could not be opened", callId, opened.error);
      return ctx.shutdown("call not opened");
    }
    mark("opened");
    if (opened.call.live && ending) return ctx.shutdown(NOT_SET_UP);
    if (opened.call.live) return runLiveCall({ ctx, call: opened.call, providers, facts, identity, monitoring, cancelled: () => store.get(callId).then((now) => !!now && now.status !== "live"), ...(prebuiltLive ? { prebuilt: prebuiltLive } : {}) });
    const made = await (prebuiltClassic ?? makeProviders(providers, { keyterms: callKeyterms(opened.call.session.package) }));
    mark("providers");
    const { tuning } = providers;
    const session = voiceSession(made, made.fake ? {} : { turn: tuning });
    const patience = made.patience;
    let firstSound = false;
    session.on(voice.AgentSessionEventTypes.AgentStateChanged, ev => {
      if (firstSound || ev.newState !== "speaking") return;
      firstSound = true;
      log("opening first sound", { callId, sinceChildMs: Date.now() - childAt, sinceJobMs: Date.now() - jobAt, marks });
      setTimeout(() => log("opening marks", { callId, marks }), 9000);
    });
    const encoder = new TextEncoder();
    const notify = (update: CallUpdate) => {
      ctx.room.localParticipant?.publishData(encoder.encode(JSON.stringify(update)), { reliable: true, topic: "maya.call", destination_identities: [identity] }).catch(() => {});
    };
    const sender = createBoardSender({ sessionId: callId, senderId: randomUUID(), snapshot: opened.call.boardSnapshot, transport: boardRpcTransport(ctx.room.localParticipant!, identity, randomUUID) });
    const samples: CueMeasurement[] = [];
    const board = createBoardSpeech({ sender, now: () => Date.now(), observe: snapshot => opened.call.observeBoard(snapshot), measure: sample => {
      samples.push(sample);
      log("board cue", { callId, fakeAudio: made.tts.provider === "fake", ...sample });
    } });
    const turnSamples: VoiceTurnSample[] = [];
    const ackLimit = Number(process.env.MAYA_ACK_LIMIT_MS);
    const run = new VoiceCallRun(session, opened.call, { board, notify,
      ...(made.fake ? {} : { numberContinueMs: tuning.numberContinueMs, dropSilentPeakDbfs: tuning.dropSilentPeakDbfs, detectorMinSilenceMs: tuning.detectorMinSilenceMs }),
      ...(patience ? { patience: { ...turnSilences(tuning), set: (limits: TurnSilence) => patience.setSilence(limits) } } : {}),
      ...(process.env.MAYA_ACK_LIMIT_MS?.trim() && Number.isFinite(ackLimit) && ackLimit >= 0 ? { ackLimitMs: ackLimit } : {}),
      measureTurn: sample => {
        turnSamples.push(sample);
        log("voice turn", { callId, fakeProviders: { speechToText: made.stt.provider === "fake", voice: made.tts.provider === "fake" }, ...sample, clock: telemetry().turnClock(sample.turnId) });
      },
      closed: async () => {
        log("board cue report", { callId, fakeAudio: made.tts.provider === "fake", groups: cueReport(samples) });
        log("voice turn report", { callId, fakeProviders: { speechToText: made.stt.provider === "fake", voice: made.tts.provider === "fake" }, ...voiceTurnReport(turnSamples), interimHints: telemetry().interimHints });
        await monitoring.flush();
        await ctx.shutdown("call ended");
      } });

    let live = false;
    const local = ctx.room.localParticipant!;
    await local.setAttributes({ "maya.speech": made.fakeSpeech ? "fake" : "live", "maya.segment": String(run.segment) });
    local.registerRpcMethod("maya.hang_up", async (data) => {
      if (data.callerIdentity !== identity) throw new RpcError(1403, "not this call's child");
      void run.hangUp();
      return "ok";
    });
    if (made.fakeSpeech) {
      const speech = made.fakeSpeech;
      local.registerRpcMethod("maya.fake.say", async (data) => {
        if (data.callerIdentity !== identity) throw new RpcError(1403, "not this call's child");
        const text = (JSON.parse(data.payload || "{}") as { text?: unknown }).text;
        if (typeof text !== "string" || !text.trim() || text.length > 500) throw new RpcError(1400, "say 1 to 500 characters");
        return speech.say(text.trim()) ? "heard" : "not listening";
      });
    }
    ctx.room.on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
      if (!live || p.identity !== identity) return;
      void run.childLeft(p.disconnectReason === DisconnectReason.CLIENT_INITIATED ? "hang_up" : "dropped", p.disconnectReason);
    });
    const back = (p: RemoteParticipant) => {
      if (live && presenceOf(ctx.room, facts, p) === "here") void run.childJoined();
    };
    ctx.room.on(RoomEvent.ParticipantConnected, back);
    ctx.room.on(RoomEvent.TrackPublished, (_publication, p: RemoteParticipant) => back(p));
    ctx.room.on(RoomEvent.TrackSubscribed, (_track, _publication, p: RemoteParticipant) => back(p));

    await session.start({
      agent: run.agent,
      room: ctx.room,
      inputOptions: { participantIdentity: identity, textEnabled: false, closeOnDisconnect: false },
      record: false,
    });
    run.attachBoardAudio();
    run.attachTurnTiming();
    made.tts.prewarm();
    const readyAt = Date.now();
    let poll: ReturnType<typeof setInterval> | null = null;
    const cancelled = new Promise<"cancelled">((resolve) => {
      poll = setInterval(() => {
        void store.get(callId).then((now) => { if (now && now.status !== "live") resolve("cancelled"); }, () => {});
      }, CANCEL_POLL_MS);
    });
    const outcome = await Promise.race([waitForChild(ctx.room, facts, { log: message => log(message, callId) }), cancelled]);
    if (poll !== null) clearInterval(poll);
    if (outcome === "cancelled") {
      log("the call ended before the child's microphone", callId);
      await run.standDown();
      return ctx.shutdown("the call ended before the child's microphone");
    }
    const waited = outcome;
    if (!waited.child) {
      const why = waited.why === "no_join" ? "the child did not join" : "the child joined but never turned on the microphone";
      log(why, callId);
      await run.standDown();
      return ctx.shutdown(why);
    }
    childAt = Date.now();
    marks.readyBeforeChild = childAt - readyAt;
    ctx.addShutdownCallback(async () => { try { await run.workerShutdown(); } finally { await Promise.all([flushAiUsage(), monitoring.flush()]); } });
    const joined = run.agentJoined().then(() => mark("agentJoined"));
    live = true;
    const stillHere = ctx.room.remoteParticipants.get(identity);
    await Promise.all([joined, stillHere && presenceOf(ctx.room, facts, stillHere) === "here" ? run.childJoined().then(() => mark("childJoined")) : null]);
    if (run.done) { await run.done; return; }
    log("call running", callId, providers.ids.speechToText, providers.ids.voice, { wordTimings: asksWordTimings(providers.voice) ? "requested" : "sentence ends only", tuning: made.fake ? "fake providers: LiveKit defaults" : tuning });
  }),
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv.length > 2) {
  const limit = Number(process.env.MAYA_VOICE_LOAD_LIMIT);
  cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url), agentName: VOICE_AGENT_NAME, shutdownProcessTimeout: SHUTDOWN_MS, ...(limit > 0 && limit <= 1 ? { loadThreshold: limit } : {}) }));
}
