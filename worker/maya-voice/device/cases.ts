import { atLevel, echoey, joined, mixed, msOf, silence, television, withHoles } from "./sound";

export const TALKING = 2500;
export const SOFT = 600;
export const FAR = 250;
const TV = 350;
const SIBLING = 500;

export type Script = readonly (string | number)[];
export type Speak = (words: string, who: "child" | "sibling") => Int16Array;

export interface DeviceCase {
  id: string;
  child: Script;
  level: number;
  sibling?: { script: Script; level: number };
  room?: true;
  tv?: number;
  holesEveryMs?: number;
  cutIn?: true;
  look: string;
}

export const DEVICE_CASES: readonly DeviceCase[] = [
  { id: "plain", child: ["it's sixty six"], level: TALKING, look: "Maya says 66 is right. Set the volume with this one." },
  { id: "short-pause", child: ["it's sixty", 350, "six"], level: TALKING, look: "Maya makes no sound in the pause and hears 66, not 60." },
  { id: "long-pause", child: ["it's sixty", 1200, "six"], level: TALKING, look: "Maya hears 66. She never treats 60 as the answer." },
  { id: "soft", child: ["it's sixty six"], level: SOFT, look: "Maya hears 66 or asks to hear it again. She does not guess a number." },
  { id: "far", child: ["it's sixty six"], level: FAR, look: "Maya hears 66 or asks to hear it again. She does not guess a number." },
  { id: "echoey-room", child: ["it's sixty six"], level: TALKING, room: true, look: "Maya hears 66 once, not twice." },
  { id: "tv", child: [4500, "it's sixty six"], level: TALKING, tv: TV, look: "Maya hears 66 over the TV and can still be heard herself." },
  { id: "sibling", child: [2200, "it's sixty six"], level: TALKING, sibling: { script: ["is it fifty six"], level: SIBLING }, look: "Write down whose number Maya answers. She cannot tell voices apart." },
  { id: "cut-in", child: ["wait"], level: TALKING, cutIn: true, look: "Maya stops within half a second and answers the child." },
  { id: "holes", child: ["it's sixty six"], level: TALKING, holesEveryMs: 300, look: "Maya hears 66 or asks to hear it again. She does not guess a number." },
];

export const said = (script: Script, voice: (words: string) => Int16Array) => joined(...script.map((x) => (typeof x === "number" ? silence(x) : voice(x))));

export function clip(plan: DeviceCase, speak: Speak): Int16Array {
  let pcm = said(plan.child, (words) => atLevel(speak(words, "child"), plan.level));
  if (plan.room) pcm = echoey(pcm);
  if (plan.sibling) { const { script, level } = plan.sibling; pcm = mixed(pcm, said(script, (words) => atLevel(speak(words, "sibling"), level))); }
  if (plan.tv) pcm = mixed(pcm, television(msOf(pcm) + 500, plan.tv));
  return plan.holesEveryMs ? withHoles(pcm, plan.holesEveryMs) : pcm;
}
