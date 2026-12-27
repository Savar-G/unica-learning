"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Room as LkRoom } from "livekit-client";
import { useMicMeter } from "@/components/mic-meter";
import { createBoardReceiver, type BoardSnapshot } from "@/lib/board-protocol";
import { BOARD_RPC, boardRpcHandler } from "@/lib/board-rpc";
import { voiceDisconnectReason } from "@/lib/maya-voice-close-reason";
import type { VoiceTicket } from "@/lib/maya-voice";
import { newAttemptId, voiceStartTrace, type PrejoinDropReason, type PrejoinReason, type PrejoinStage, type VoiceStartDetail, type VoiceStartEvent, type VoiceTapLabel } from "@/lib/maya-voice-start-trace";
import { oneAtATime, readNewLines, type NewLines } from "@/lib/maya-voice-lines";
import { addHeard, childTranscription, clearHeard, heardFinals, heardSegment, heardText, TRANSCRIPTION_TOPIC, type HeardSegment } from "@/lib/maya-voice-hearing";

export type MicState = "idle" | "asking" | "working" | "blocked" | "none" | "failed";
export type CallPhase = "ready" | "connecting" | "waiting" | "live" | "ending" | "ended" | "failed";
export type MayaState = "listening" | "thinking" | "speaking" | null;

export type VoiceErrorCode = "technical_issue" | "disconnected" | "no_maya" | "failed" | (string & {});

export const MAYA_JOIN_MS = 45_000;

export const PREJOIN_LIFE_MS = 4.5 * 60_000;

export const PREJOIN_WAIT_MS = 10_000;

// External (livekit-client): a healthy resume can take about 3.5 s (up to 0.5 s retry jitter, then 3 s waiting for ICE evidence).
export const RECONNECT_SLOW_MS = 4_000;

const READ_MS = 8_000;
const READ_WHEN_TOLD_MS = 30_000;

const MIC_OPTIONS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

type LiveKit = typeof import("livekit-client");
const loadLiveKit = (): Promise<LiveKit> => {
  const loading = import("livekit-client");
  loading.catch(() => {});
  return loading;
};
interface BuiltRoom { room: LkRoom; use(): void; readMaya(micOn?: true): void; watchJoin(): void; closed(): boolean }
interface Prepared {
  callId: string;
  attempt: string;
  built: BuiltRoom | null;
  stage: Exclude<PrejoinStage, "none">;
  state: "pending" | "ready" | "claimed" | "dropped";
  timer: ReturnType<typeof setTimeout> | null;
  settled: Promise<BuiltRoom | null>;
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function micError(e: unknown): MicState {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  return "failed";
}

export function useMicCheck() {
  const [state, setState] = useState<MicState>("idle");
  const { attach, setLevel } = useMicMeter();
  const stop = useRef<(() => void) | null>(null);
  const generation = useRef(0);

  const release = useCallback(() => {
    generation.current++;
    stop.current?.();
    stop.current = null;
  }, []);
  useEffect(() => release, [release]);

  const check = useCallback(async () => {
    release();
    const mine = generation.current;
    if (!navigator.mediaDevices?.getUserMedia) return setState("failed");
    setState("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (mine !== generation.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      audio.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let frame = 0;
      const read = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
        setLevel(Math.min(1, peak * 2.5));
        frame = requestAnimationFrame(read);
      };
      read();
      stop.current = () => {
        cancelAnimationFrame(frame);
        stream.getTracks().forEach((t) => t.stop());
        void audio.close();
        setLevel(0);
      };
      setState("working");
    } catch (e) {
      if (mine === generation.current) setState(micError(e));
    }
  }, [release, setLevel]);

  return { state, meter: attach, check, release };
}

export interface MayaVoiceRoomOptions {
  callId: string;
  getTicket(): Promise<Pick<VoiceTicket, "url" | "token">>;
  onUpdate(): Promise<void>;
  onLines?(more: NewLines, revision: number): boolean;
  onEnded(callId: string): Promise<void>;
  onBoard?(snapshot: BoardSnapshot, restored: boolean): void;
}

export function useMayaVoiceRoom(options: MayaVoiceRoomOptions) {
  const { callId } = options;
  const [phase, setPhase] = useState<CallPhase>("ready");
  const [maya, setMaya] = useState<MayaState>(null);
  const [reconnectSlow, setReconnectSlow] = useState(false);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setLinkDown = useCallback((down: boolean) => {
    if (down) {
      slowTimer.current ??= setTimeout(() => setReconnectSlow(true), RECONNECT_SLOW_MS);
      return;
    }
    if (slowTimer.current) clearTimeout(slowTimer.current);
    slowTimer.current = null;
    setReconnectSlow(false);
  }, []);
  const [error, setError] = useState<VoiceErrorCode | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [fakeSpeech, setFakeSpeech] = useState(false);
  const [sending, setSending] = useState(false);
  const [heard, setHeard] = useState<HeardSegment[]>([]);
  const heardLine = useRef<HeardSegment[]>([]);
  const setLine = useCallback((line: HeardSegment[]) => { heardLine.current = line; setHeard(line); }, []);
  const room = useRef<LkRoom | null>(null);
  const latest = useRef(options);
  useEffect(() => { latest.current = options; });
  const reading = useRef<(() => Promise<void>) | null>(null);
  const read = useCallback(() => (reading.current ??= oneAtATime(() => latest.current.onUpdate()))(), []);
  const told = useRef({ at: 0, on: false });
  const endNotification = useRef<{ room: LkRoom; notify(): Promise<void> } | null>(null);
  const agent = useRef<string | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const audioHost = useCallback((el: HTMLDivElement | null) => { host.current = el; }, []);
  const liveSince = useRef<number | null>(null);
  const prepared = useRef<Prepared | null>(null);
  const roomCall = useRef<string | null>(null);
  const turn = useRef(0);
  const tapping = useRef<{ callId: string; turn: number; done: Promise<void> } | null>(null);
  const claimed = useRef<Prepared | null>(null);
  const previousCall = useRef(callId);
  const roomAttempt = useRef<string | null>(null);
  const mark = useCallback((attempt: string | null, event: VoiceStartEvent, detail?: VoiceStartDetail) => {
    try { voiceStartTrace().mark(callId, attempt, event, detail); } catch {}
  }, [callId]);

  const dropPrepared = useCallback((p: Prepared, drop: PrejoinDropReason) => {
    if (prepared.current === p) prepared.current = null;
    if (p.state === "dropped") return;
    p.state = "dropped";
    if (p.timer) clearTimeout(p.timer);
    try { voiceStartTrace().mark(p.callId, p.attempt, "prepare_dropped", { drop }); } catch {}
    void p.built?.room.disconnect();
  }, []);

  const invalidate = useCallback(() => {
    turn.current++;
    tapping.current = null;
    const p = claimed.current;
    claimed.current = null;
    if (p) dropPrepared(p, "abandoned");
  }, [dropPrepared]);

  const leave = useCallback(() => {
    const p = prepared.current;
    if (p) dropPrepared(p, "left");
  }, [dropPrepared]);

  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => setSeconds(liveSince.current ? Math.floor((Date.now() - liveSince.current) / 1000) : 0), 500);
    return () => clearInterval(t);
  }, [phase]);

  // External (livekit-client): Room owns disconnecting on pagehide/beforeunload/freeze, so these listeners only record telemetry.
  const markOwned = useCallback((event: VoiceStartEvent, detail?: VoiceStartDetail) => {
    const p = claimed.current ?? prepared.current;
    const id = room.current ? roomCall.current : p?.callId;
    const attempt = room.current ? roomAttempt.current : p?.attempt;
    if (id) { try { voiceStartTrace().mark(id, attempt ?? null, event, detail); } catch {} }
  }, []);
  useEffect(() => {
    const pagehide = () => markOwned("page_lifecycle", { lifecycle: "pagehide" });
    const beforeunload = () => markOwned("page_lifecycle", { lifecycle: "beforeunload" });
    const freeze = () => markOwned("page_lifecycle", { lifecycle: "freeze" });
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("beforeunload", beforeunload);
    document.addEventListener("freeze", freeze);
    return () => {
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("beforeunload", beforeunload);
      document.removeEventListener("freeze", freeze);
    };
  }, [markOwned]);

  useEffect(() => () => {
    markOwned("component_close");
    invalidate();
    void room.current?.disconnect();
    setLinkDown(false);
    leave();
  }, [leave, invalidate, markOwned, setLinkDown]);

  useEffect(() => {
    if (previousCall.current === callId) return;
    previousCall.current = callId;
    setSeconds(0);
    setLinkDown(false);
    invalidate();
    const early = prepared.current;
    if (early && early.callId !== callId) dropPrepared(early, "other_call");
    const r = room.current;
    if (!r || roomCall.current === callId) return;
    try { voiceStartTrace().mark(roomCall.current!, roomAttempt.current, "call_replaced"); } catch {}
    room.current = null;
    roomCall.current = null;
    agent.current = null;
    liveSince.current = null;
    void r.disconnect();
  }, [callId, invalidate, dropPrepared, setLinkDown]);

  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => {
      if (told.current.on && Date.now() - told.current.at < READ_WHEN_TOLD_MS) return;
      told.current.at = Date.now();
      void read().catch(() => {});
    }, READ_MS);
    return () => clearInterval(t);
  }, [phase, read]);

  const build = useCallback(({ Room, RoomEvent, Track, ParticipantKind }: LiveKit, attempt: string): BuiltRoom => {
    const onEnded = () => latest.current.onEnded(callId);
    const r = new Room({ adaptiveStream: false, dynacast: false });
    let terminal = false;
    let closed = false;
    let used = false;
    const once = new Set<VoiceStartEvent>();
    const markOnce = (event: VoiceStartEvent) => {
      if (once.has(event)) return;
      once.add(event);
      try { voiceStartTrace().mark(callId, attempt, event); } catch {}
    };
    const watchPlayback = (el: HTMLMediaElement) => {
      try { el.addEventListener("playing", () => { if (room.current === r) markOnce("remote_playback"); }, { once: true }); } catch {}
    };
    let newestSegment = -1;
    let childHeard = false;
    let notification: Promise<void> | null = null;
    const refreshEnded = () => notification ??= Promise.resolve().then(onEnded);
    const isMaya = (p: { kind?: unknown } | undefined) => p?.kind === ParticipantKind.AGENT;
    const segmentOf = (p: { attributes: Record<string, string> }) => {
      const raw = p.attributes["maya.segment"];
      const n = raw === undefined || raw === "" ? -1 : Number(raw);
      return Number.isSafeInteger(n) && n >= 0 ? n : -1;
    };
    const reconnecting = () => ["reconnecting", "signalReconnecting"].includes(String(r.state));
    const readLink = () => { if (room.current === r) setLinkDown(reconnecting()); };
    const mayaGone = () => {
      if (room.current !== r || terminal || liveSince.current === null) return;
      if (reconnecting()) return;
      if ([...r.remoteParticipants.values()].some((p) => isMaya(p) && segmentOf(p) >= newestSegment)) return;
      liveSince.current = null;
      setError("disconnected");
      setPhase("failed");
      void read().catch(() => {});
    };
    const readMaya = (micOn?: true) => {
      childHeard ||= micOn === true;
      if (room.current !== r || terminal) return;
      const candidates = [...r.remoteParticipants.values()].filter((p) => isMaya(p) && segmentOf(p) >= newestSegment);
      const p = candidates.sort((a, b) => segmentOf(b) - segmentOf(a) || Number(b.identity === agent.current) - Number(a.identity === agent.current))[0];
      agent.current = p?.identity ?? null;
      if (!p) {
        setMaya(null);
        // External (livekit-client): full reconnect removes remote participants synchronously before entering Reconnecting in the same task.
        if (liveSince.current !== null) queueMicrotask(mayaGone);
        return;
      }
      newestSegment = Math.max(newestSegment, segmentOf(p));
      markOnce("agent_present");
      setFakeSpeech(p.attributes["maya.speech"] === "fake");
      const s = p.attributes["lk.agent.state"];
      setMaya(s === "listening" || s === "thinking" || s === "speaking" ? s : null);
      if (childHeard && liveSince.current === null && segmentOf(p) >= 0) {
        liveSince.current = Date.now();
        markOnce("maya_live");
        setError(null);
        setPhase("live");
      }
    };
    const storageKey = `unica-voice-board:${callId}`;
    let saved: { epoch?: number; snapshot?: BoardSnapshot } = {};
    try { saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}"); } catch {}
    let receiver: ReturnType<typeof createBoardReceiver>;
    try { receiver = createBoardReceiver({ sessionId: callId, epoch: saved.epoch, snapshot: saved.snapshot, clock: () => Date.now() }); }
    catch { receiver = createBoardReceiver({ sessionId: callId, clock: () => Date.now() }); }
    const changed = (restored = false) => {
      const snapshot = receiver.snapshot();
      try { sessionStorage.setItem(storageKey, JSON.stringify({ epoch: receiver.epoch(), snapshot })); } catch {}
      latest.current.onBoard?.(snapshot, restored);
    };
    const handleBoard = boardRpcHandler(receiver, { changed, allowed: identity => {
      const p = [...r.remoteParticipants.values()].find(p => p.identity === identity);
      return room.current === r && !terminal && identity === agent.current && isMaya(p) && !!p && segmentOf(p) === newestSegment;
    } });
    r.localParticipant.registerRpcMethod(BOARD_RPC, async data => handleBoard(data.callerIdentity, data.payload));
    r.registerTextStreamHandler(TRANSCRIPTION_TOPIC, (reader, from) => {
      void (async () => {
        if (room.current !== r || terminal) return;
        const microphone = r.localParticipant.getTrackPublication(Track.Source.Microphone)?.trackSid ?? null;
        const attributes = reader.info.attributes;
        if (!childTranscription({ identity: from.identity, attributes, child: r.localParticipant.identity, maya: agent.current, microphone })) return;
        let text = "";
        try { text = await reader.readAll(); } catch { return; }
        const segment = heardSegment(attributes, text);
        if (segment && room.current === r && !terminal) setLine(addHeard(heardLine.current, segment));
      })();
    });
    r.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (track.kind === Track.Kind.Audio && isMaya(participant)) markOnce("agent_track_subscribed");
      if (room.current !== r || track.kind !== Track.Kind.Audio) return;
      const el = track.attach();
      watchPlayback(el);
      host.current?.appendChild(el);
    });
    r.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((el) => el.remove()));
    r.on(RoomEvent.ParticipantConnected, (p) => {
      if (isMaya(p)) markOnce("agent_present");
      readMaya();
    });
    r.on(RoomEvent.ParticipantDisconnected, () => readMaya());
    r.on(RoomEvent.ParticipantAttributesChanged, () => readMaya());
    r.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      if (room.current !== r || topic !== "maya.call" || !isMaya(participant) || !participant || participant.identity !== agent.current) return;
      let update: { ended?: boolean; error?: string; segment?: number; revision?: number; more?: unknown } = {};
      try {
        update = JSON.parse(new TextDecoder().decode(payload));
      } catch {}
      if (segmentOf(participant) < 0 || update.segment !== segmentOf(participant)) { void read().catch(() => {}); return; }
      if (update.error === "technical_issue") {
        setError("technical_issue");
        setPhase("failed");
        void r.disconnect();
        refreshEnded();
      } else if (update.ended) {
        terminal = true;
        setLine([]);
        setError(null);
        setPhase("ended");
        void r.disconnect();
        refreshEnded();
      } else {
        const saved = heardFinals(heardLine.current);
        const clear = () => { if (room.current === r) setLine(clearHeard(heardLine.current, saved)); };
        const more = readNewLines(update.more);
        if (more && typeof update.revision === "number" && latest.current.onLines?.(more, update.revision)) {
          told.current = { at: Date.now(), on: true };
          clear();
        } else void read().then(clear, () => {});
      }
    });
    const roomMark = (event: VoiceStartEvent, detail?: VoiceStartDetail) => {
      try { voiceStartTrace().mark(callId, attempt, event, detail); } catch {}
    };
    r.on(RoomEvent.Reconnecting, () => { roomMark("sdk_reconnecting"); readLink(); });
    r.on(RoomEvent.SignalReconnecting, () => { roomMark("sdk_signal_reconnecting"); readLink(); });
    r.on(RoomEvent.Reconnected, () => { roomMark("sdk_reconnected"); readLink(); readMaya(); });
    r.on(RoomEvent.Disconnected, reason => {
      roomMark("sdk_disconnected", { disconnectReason: voiceDisconnectReason(reason) });
      closed = true;
      const early = prepared.current;
      if (early?.built?.room === r) dropPrepared(early, "disconnected");
      if (room.current !== r) return;
      room.current = null;
      roomCall.current = null;
      invalidate();
      agent.current = null;
      liveSince.current = null;
      setMaya(null);
      setLinkDown(false);
      setLine([]);
      if (terminal) return;
      setPhase("failed");
      setError((current) => current ?? "disconnected");
      refreshEnded();
    });
    return {
      room: r,
      use() {
        if (used) return;
        used = true;
        room.current = r;
        roomCall.current = callId;
        roomAttempt.current = attempt;
        readLink();
        told.current = { at: 0, on: false };
        endNotification.current = { room: r, notify: refreshEnded };
        changed(true);
        for (const p of r.remoteParticipants.values()) {
          for (const publication of p.audioTrackPublications?.values() ?? []) {
            if (!publication.track) continue;
            const el = publication.track.attach();
            watchPlayback(el);
            host.current?.appendChild(el);
          }
        }
      },
      closed: () => closed,
      readMaya,
      watchJoin() {
        setTimeout(() => {
          if (liveSince.current === null && room.current === r) {
            setError("no_maya");
            setPhase("failed");
            void r.disconnect();
            room.current = null;
            roomCall.current = null;
          }
        }, MAYA_JOIN_MS);
      },
    };
  }, [callId, setLine, setLinkDown, dropPrepared, invalidate, read]);

  const prepare = useCallback(async () => {
    if ((room.current && roomCall.current === callId) || prepared.current) return;
    let settle: (b: BuiltRoom | null) => void = () => {};
    const settled = new Promise<BuiltRoom | null>((resolve) => { settle = resolve; });
    const mine: Prepared = { callId, attempt: newAttemptId(), built: null, stage: "ticket", state: "pending", timer: null, settled };
    prepared.current = mine;
    const at = mine.attempt;
    const dropped = () => mine.state === "dropped";
    mark(at, "prepare_requested");
    let step: "ticket" | "module" | "connect" = "ticket";
    try {
      mark(at, "ticket_begin");
      const loading = loadLiveKit();
      const ticket = await latest.current.getTicket();
      mark(at, "ticket_end", { ok: true });
      if (dropped()) return settle(null);
      step = "module";
      mine.stage = "module";
      const lk = await loading;
      mark(at, "module_ready");
      if (dropped()) return settle(null);
      const built = build(lk, at);
      mine.built = built;
      step = "connect";
      mine.stage = "connect";
      mark(at, "room_connect_begin");
      await built.room.connect(ticket.url, ticket.token);
      mark(at, "room_connect_end", { ok: true });
      if (dropped()) {
        void built.room.disconnect();
        return settle(null);
      }
      mine.stage = "ready";
      if (mine.state === "pending") {
        mine.state = "ready";
        mark(at, "prepare_ready");
        mine.timer = setTimeout(() => { if (prepared.current === mine) dropPrepared(mine, "expired"); }, PREJOIN_LIFE_MS);
      }
      settle(built);
    } catch {
      if (step === "ticket") mark(at, "ticket_end", { ok: false });
      else if (step === "connect") mark(at, "room_connect_end", { ok: false });
      if (prepared.current === mine) prepared.current = null;
      if (mine.state !== "dropped") {
        mine.state = "dropped";
        mark(at, "prepare_dropped", { drop: "failed" });
      }
      void mine.built?.room.disconnect();
      settle(null);
    }
  }, [build, callId, mark, dropPrepared]);

  const markTap = useCallback((label: VoiceTapLabel, premade?: "ready" | "starting" | "none") => {
    mark(null, "tap", premade ? { label, premade } : { label });
  }, [mark]);

  const goLive = useCallback(async (b: BuiltRoom, attempt: string, audioFirst: boolean, current: () => boolean) => {
    if (!current()) { void b.room.disconnect(); return; }
    if (claimed.current?.built === b) claimed.current = null;
    b.use();
    b.readMaya();
    const startAudio = () => {
      mark(attempt, "start_audio_begin");
      const audio = b.room.startAudio().then(() => mark(attempt, "start_audio_end", { ok: true }), (e) => { mark(attempt, "start_audio_end", { ok: false }); throw e; });
      audio.catch(() => {});
      return audio;
    };
    // External (Safari): blocks remote WebRTC audio playback unless startAudio() is called synchronously inside a user tap gesture.
    const audio = audioFirst ? startAudio() : null;
    mark(attempt, "mic_begin");
    try { await b.room.localParticipant.setMicrophoneEnabled(true, MIC_OPTIONS); } catch (e) { mark(attempt, "mic_end", { ok: false }); throw e; }
    mark(attempt, "mic_end", { ok: true });
    if (!current()) { void b.room.disconnect(); return; }
    await (audio ?? startAudio());
    if (!current()) { void b.room.disconnect(); return; }
    setPhase((c) => (c === "connecting" ? "waiting" : c));
    b.readMaya(true);
    b.watchJoin();
  }, [mark]);

  const join = useCallback(async (mine: number) => {
    const current = () => turn.current === mine && latest.current.callId === callId;
    setError(null);
    setPhase("connecting");
    setLine([]);
    liveSince.current = null;
    agent.current = null;
    const old = room.current;
    room.current = null;
    roomCall.current = null;
    void old?.disconnect();
    const fail = (e: unknown) => {
      if (!current()) return;
      setError(e instanceof Error ? e.message || "failed" : "failed");
      setPhase("failed");
      void room.current?.disconnect();
      room.current = null;
      roomCall.current = null;
    };
    const early = prepared.current;
    prepared.current = null;
    claimed.current = early;
    if (early?.timer) clearTimeout(early.timer);
    const stage: PrejoinStage = early ? early.stage : "none";
    let reason: PrejoinReason = "not_prepared";
    if (early && early.callId !== callId) {
      reason = "other_call";
      dropPrepared(early, "other_call");
    } else if (early && early.state === "ready" && early.built && !early.built.closed()) {
      early.state = "claimed";
      mark(early.attempt, "prejoin_decision", { decision: "reuse_ready", reason: "ready", prejoin: stage });
      try { await goLive(early.built, early.attempt, true, current); } catch (e) { fail(e); }
      return;
    } else if (early && early.state === "pending") {
      early.state = "claimed";
      mark(early.attempt, "prejoin_decision", { decision: "reuse_pending", reason: "pending", prejoin: stage });
      let timer: ReturnType<typeof setTimeout> | null = null;
      const late = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), PREJOIN_WAIT_MS); });
      const got = await Promise.race([early.settled, late]);
      if (timer) clearTimeout(timer);
      if (!current()) {
        dropPrepared(early, "abandoned");
        if (got && got !== "timeout") void got.room.disconnect();
        return;
      }
      if (got && got !== "timeout" && !got.closed()) {
        mark(early.attempt, "prejoin_wait_end", { ok: true });
        try { await goLive(got, early.attempt, false, current); } catch (e) { fail(e); }
        return;
      }
      mark(early.attempt, "prejoin_wait_end", { ok: false });
      reason = got === "timeout" ? "prejoin_timeout" : "prejoin_failed";
      dropPrepared(early, got === "timeout" ? "abandoned" : "failed");
    } else if (early) {
      reason = "closed";
      dropPrepared(early, "disconnected");
    }
    const attempt = newAttemptId();
    mark(attempt, "prejoin_decision", { decision: "fresh", reason, prejoin: stage });
    let step: "ticket" | "connect" | "other" = "ticket";
    try {
      mark(attempt, "ticket_begin");
      const loading = loadLiveKit();
      const ticket = await latest.current.getTicket();
      mark(attempt, "ticket_end", { ok: true });
      if (!current()) return;
      step = "other";
      const lk = await loading;
      mark(attempt, "module_ready");
      if (!current()) return;
      const b = build(lk, attempt);
      b.use();
      step = "connect";
      mark(attempt, "room_connect_begin");
      await b.room.connect(ticket.url, ticket.token);
      mark(attempt, "room_connect_end", { ok: true });
      step = "other";
      if (!current()) {
        if (room.current === b.room) { room.current = null; roomCall.current = null; }
        void b.room.disconnect();
        return;
      }
      await goLive(b, attempt, false, current);
    } catch (e) {
      if (step === "ticket") mark(attempt, "ticket_end", { ok: false });
      else if (step === "connect") mark(attempt, "room_connect_end", { ok: false });
      if (current()) fail(e);
    }
  }, [build, callId, dropPrepared, goLive, mark, setLine]);

  const connect = useCallback((): Promise<void> => {
    const now = tapping.current;
    if (now && now.callId === callId && now.turn === turn.current) return now.done;
    const mine = ++turn.current;
    const done = join(mine).finally(() => {
      if (tapping.current?.turn === mine) { tapping.current = null; claimed.current = null; }
    });
    tapping.current = { callId, turn: mine, done };
    return done;
  }, [join, callId]);

  const hangUp = useCallback(async (source?: "button") => {
    const owner = roomCall.current ?? claimed.current?.callId ?? prepared.current?.callId ?? callId;
    const attempt = room.current ? roomAttempt.current : claimed.current?.attempt ?? prepared.current?.attempt ?? null;
    const closeMark = (event: VoiceStartEvent, detail?: VoiceStartDetail) => {
      try { voiceStartTrace().mark(owner, attempt, event, detail); } catch {}
    };
    if (source === "button") closeMark("hang_up_button");
    closeMark("hang_up_requested");
    invalidate();
    const r = room.current;
    if (!r) return;
    const notify = endNotification.current?.room === r ? endNotification.current.notify : null;
    setPhase("ending");
    try {
      if (agent.current) {
        closeMark("hang_up_rpc_begin");
        try {
          await r.localParticipant.performRpc({ destinationIdentity: agent.current, method: "maya.hang_up", payload: "", responseTimeout: 5000 });
          closeMark("hang_up_rpc_end", { ok: true });
        } catch (e) { closeMark("hang_up_rpc_end", { ok: false }); throw e; }
      }
    } catch {}
    try {
      await r.disconnect();
    } finally {
      if (room.current === r) {
        room.current = null;
        roomCall.current = null;
        agent.current = null;
        liveSince.current = null;
        setMaya(null);
        setPhase("failed");
        setError("disconnected");
      }
      await notify?.();
    }
  }, [invalidate, callId]);

  const say = useCallback(async (words: string): Promise<boolean> => {
    const text = words.trim();
    if (!text || !room.current || !agent.current || sending) return false;
    setSending(true);
    try {
      await room.current.localParticipant.performRpc({ destinationIdentity: agent.current, method: "maya.fake.say", payload: JSON.stringify({ text }), responseTimeout: 5000 });
      return true;
    } catch {
      setError("failed");
      return false;
    } finally {
      setSending(false);
    }
  }, [sending]);

  const hearing = heardText(heard);
  return { phase, maya, reconnectSlow, error, seconds, fakeSpeech, sending, hearing, audioHost, prepare, leave, connect, hangUp, say, markTap };
}
