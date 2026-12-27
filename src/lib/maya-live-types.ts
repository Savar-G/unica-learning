import type { Batch } from "@/lib/board";
import type { LiveCheck, Spot } from "@/lib/maya-live-math";
import type { Said } from "@/lib/maya-live-talk";

export interface LiveHeard {
  notes: string[];
  board: Batch[];
  leaving: boolean;
}

export interface LiveSaid {
  board: Batch[];
  review: LiveCheck | null;
  spot: Spot;
}

export interface OwedWords { text: string; at: number; said?: Said }
export interface HeldLine { text: string; from: number; to?: number }
