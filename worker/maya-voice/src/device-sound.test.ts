import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clip, DEVICE_CASES, FAR, SOFT, TALKING } from "../device/cases";
import { writeClips } from "../device/clips";
import { speak } from "../device/room";
import { atLevel, echoey, higher, HOLE_MS, msOf, RATE, rms, samplesIn, television, toneWord, trimmed, withHoles } from "../device/sound";
import { wav } from "./pcm";

const word = toneWord(400, 400, TALKING);

describe("the pretend sound for device tests", () => {
  it("is the same every time, and every case has its own name and something to look for", () => {
    expect(new Set(DEVICE_CASES.map((x) => x.id)).size).toBe(DEVICE_CASES.length);
    for (const plan of DEVICE_CASES) {
      expect(clip(plan, speak)).toEqual(clip(plan, speak));
      expect(plan.look).not.toBe("");
    }
  });

  it("makes a voice as loud as asked, and leaves a longer tail in an echoey room", () => {
    for (const level of [FAR, SOFT, TALKING]) expect(rms(atLevel(word, level))).toBeCloseTo(level, -1);
    const tail = echoey(word).subarray(word.length, word.length + samplesIn(150));
    expect(rms(tail)).toBeGreaterThan(TALKING / 20);
    expect(rms(television(1000, 900))).toBeCloseTo(900, -1);
  });

  it("cuts a 60 ms hole in every 300 ms", () => {
    const holes = withHoles(new Int16Array(samplesIn(3000)).fill(1000), 300);
    expect(holes.filter((x) => x === 0)).toHaveLength(samplesIn(10 * HOLE_MS));
    expect(rms(holes.subarray(samplesIn(150), samplesIn(150 + HOLE_MS)))).toBe(0);
    expect(rms(holes.subarray(0, samplesIn(150)))).toBe(1000);
  });

  it("raises a voice, cuts the silence around it, and writes a file any player opens", () => {
    expect(msOf(higher(word, 1.25))).toBeCloseTo(320, 0);
    const padded = new Int16Array(word.length + 4800);
    padded.set(word, 2400);
    expect(trimmed(padded).length).toBeLessThanOrEqual(word.length);
    const file = wav(word, RATE);
    expect(file.toString("latin1", 0, 4) + file.toString("latin1", 8, 16)).toBe("RIFFWAVEfmt ");
    expect([file.readUInt16LE(22), file.readUInt32LE(24), file.readUInt32LE(40)]).toEqual([1, 24_000, word.length * 2]);
    expect(file.readInt16LE(44 + 2 * 1000)).toBe(word[1000]);
  });

  it("writes one numbered file for each case", async () => {
    const out = await mkdtemp(join(tmpdir(), "maya-device-"));
    try {
      const made = await writeClips(out, async (words) => speak(words, "child"));
      expect(made).toHaveLength(DEVICE_CASES.length);
      expect((await readdir(out)).sort()).toEqual(made.map((x) => x.split(" ")[0]));
      expect((await readFile(join(out, "01-plain.wav"))).length).toBeGreaterThan(samplesIn(800) * 2);
    } finally { await rm(out, { recursive: true, force: true }); }
  });
});
