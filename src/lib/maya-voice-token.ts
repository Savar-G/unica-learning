import "server-only";
import { AccessToken, AgentDispatchClient, RoomAgentDispatch, RoomConfiguration, TrackSource } from "livekit-server-sdk";
import { callNeedsNotice, type MayaNotice } from "@/lib/maya-notice";
import { ATTR, childGrant, childIdentity, VOICE_AGENT_NAME, VOICE_TOKEN_TTL_SECONDS, voiceRoom, type VoiceCallFacts, type VoiceTicket } from "@/lib/maya-voice";

export type { VoiceTicket } from "@/lib/maya-voice";

export type MintResult = { ok: true; ticket: VoiceTicket } | { ok: false; error: "not_voice" | "ended" | "wrong_family" | "notice_required" };

export async function mintVoiceToken(input: {
  call: VoiceCallFacts & { kind: string };
  notice: Pick<MayaNotice, "accepted"> | null;
  parentId: string;
  childId: string;
  project: { url: string; apiKey: string; apiSecret: string };
  name?: string | null;
  now?: number;
  madeAt?: number;
  dispatch?: ((room: string, metadata: string) => Promise<void>) | null;
}): Promise<MintResult> {
  const { call } = input;
  if (call.mode !== "voice") return { ok: false, error: "not_voice" };
  if (call.status !== "live") return { ok: false, error: "ended" };
  if (call.parentId !== input.parentId || call.childId !== input.childId) return { ok: false, error: "wrong_family" };
  if (callNeedsNotice(call.kind) && !(await input.notice?.accepted(call.parentId))) return { ok: false, error: "notice_required" };
  const identity = childIdentity(call.childId);
  const at = new AccessToken(input.project.apiKey, input.project.apiSecret, {
    identity,
    name: input.name?.slice(0, 60) || "Child",
    ttl: VOICE_TOKEN_TTL_SECONDS,
    attributes: { [ATTR.call]: call.id, [ATTR.parent]: call.parentId, [ATTR.child]: call.childId },
  });
  const grant = childGrant(call.id);
  at.addGrant({ ...grant, canPublishSources: [TrackSource.MICROPHONE] });
  at.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: VOICE_AGENT_NAME, metadata: JSON.stringify({ callId: call.id }) })],
  });
  // External (LiveKit): token-embedded agent dispatch triggers only when join creates the room, so keeping it beside early dispatch never spawns duplicate workers.
  const dispatch = input.dispatch === undefined ? (process.env.NODE_ENV === "test" ? null : earlyDispatch(input.project, input.madeAt)) : input.dispatch;
  const runDispatch = dispatch ? (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        dispatch(voiceRoom(call.id), JSON.stringify({ callId: call.id })),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error("timeout")), EARLY_DISPATCH_LIMIT_MS); }),
      ]);
    } catch (e) { console.warn("[maya voice] early dispatch failed", call.id, e instanceof Error ? e.message : "unknown"); }
    finally { clearTimeout(timer); }
  })() : null;
  const [token] = await Promise.all([at.toJwt(), runDispatch]);
  const now = input.now ?? Date.now();
  return { ok: true, ticket: { url: input.project.url, token, room: voiceRoom(call.id), identity, expiresAt: new Date(now + VOICE_TOKEN_TTL_SECONDS * 1000).toISOString() } };
}

export const EARLY_DISPATCH_LIMIT_MS = 1500;
const ALONE_MS = 1000;

export function earlyDispatch(project: { url: string; apiKey: string; apiSecret: string }, madeAt = -Infinity, client: Pick<AgentDispatchClient, "listDispatch" | "createDispatch"> = new AgentDispatchClient(project.url.replace(/^ws/, "http"), project.apiKey, project.apiSecret)) {
  return async (room: string, metadata: string) => {
    if (Date.now() - madeAt > ALONE_MS && (await client.listDispatch(room).catch(() => [])).some(d => d.agentName === VOICE_AGENT_NAME)) return;
    await client.createDispatch(room, VOICE_AGENT_NAME, { metadata });
  };
}
