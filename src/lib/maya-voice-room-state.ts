// The rooms of a voice call (src/components/maya-voice-room.ts) as the browser holds them: a room with its handlers on,
// and a room joined before the Connect tap.
import type { Room as LkRoom } from "livekit-client";
import type { PrejoinStage } from "@/lib/maya-voice-start-trace";

export type LiveKit = typeof import("livekit-client");
/** A room with every handler on it. `use` makes it the call's room; until then its handlers do nothing. */
export interface BuiltRoom { room: LkRoom; use(): void; readMaya(): void; watchJoin(): void; closed(): boolean }
/**
 * A room joined before the Connect tap, for one call id. `stage` is how far the join is; `state` is who owns it: the
 * join itself (`pending`, then `ready`), the tap (`claimed`: the join goes on and hands its room to the tap), or nobody
 * (`dropped`: the join leaves its room when it ends). `settled` gives the joined room, or null when the join failed or
 * was dropped.
 */
export interface Prepared {
  callId: string;
  attempt: string;
  built: BuiltRoom | null;
  stage: Exclude<PrejoinStage, "none">;
  state: "pending" | "ready" | "claimed" | "dropped";
  timer: ReturnType<typeof setTimeout> | null;
  settled: Promise<BuiltRoom | null>;
}
