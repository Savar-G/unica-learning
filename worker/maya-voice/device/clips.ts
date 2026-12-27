import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { wav } from "../src/pcm";
import { clip, DEVICE_CASES } from "./cases";
import { higher, msOf, RATE, trimmed } from "./sound";

const PITCH = { child: 1.2, sibling: 0.9 };

export async function writeClips(out: string, spokenLine: (text: string) => Promise<Int16Array>): Promise<string[]> {
  const voices = new Map<string, Int16Array>();
  for (const { child, sibling } of DEVICE_CASES) {
    for (const words of [...child, ...(sibling?.script ?? [])]) if (typeof words === "string" && !voices.has(words)) voices.set(words, trimmed(await spokenLine(words)));
  }
  await mkdir(out, { recursive: true });
  const made: string[] = [];
  for (const [i, plan] of DEVICE_CASES.entries()) {
    const pcm = clip(plan, (words, who) => higher(voices.get(words)!, PITCH[who]));
    const name = `${String(i + 1).padStart(2, "0")}-${plan.id}.wav`;
    await writeFile(join(out, name), wav(pcm, RATE));
    made.push(`${name}  ${(msOf(pcm) / 1000).toFixed(1)} s  ${plan.look}`);
  }
  return made;
}
