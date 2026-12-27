import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { speechSentences } from "@/lib/board-speech";
import { CANDIDATES, kitConfig, SENTENCES, type Clip } from "./listening-test";
import { heardSheet, markingSheet, probeFile, probePlan, PROBES, voicesSheet, writeProbeFolders } from "./listening-probes";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const voices = (kitConfig({}, { fake: true }) as Extract<ReturnType<typeof kitConfig>, { ok: true }>).voices;
const VENDORS = [...CANDIDATES.flatMap(c => [c.id, c.name, c.model]), "fake", "inference"].map(n => n.toLowerCase());
const temp = () => mkdtempSync(join(tmpdir(), "maya-probe-"));
const run = (args: string[]) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(LIVEKIT|ELEVEN|LISTEN)_/.test(k)));
  return spawnSync(process.execPath, [join(root, "scripts/voice-listening-test.mjs"), ...args], { cwd: root, encoding: "utf8", env: { ...clean, NODE_ENV: "test" } });
};

const expectNoAnswers = (text: string) => {
  for (const p of PROBES) {
    for (const answer of [p.sent, p.means, p.topic, ...p.sent.match(/\d+[.:]\d+/g) ?? []]) expect(text).not.toContain(answer);
  }
  for (const name of VENDORS) expect(text.toLowerCase()).not.toContain(name);
};

describe("the number probes", () => {
  it("cover decimals, dollars, times and two steps, one voice request each, apart from Maya's own lines", () => {
    const sent = PROBES.map(p => p.sent);
    for (const form of [/ \d\.\d\d\./, /\$\d+\.\d\d/, /\d:\d\d/, /, then /, / − /]) expect(sent.some(s => form.test(s))).toBe(true);
    for (const s of sent) expect(speechSentences(s)).toEqual([s]);
    expect(SENTENCES.filter(s => sent.includes(s.written))).toEqual([]);
  });

  it("give a listener each sentence once, and every voice each sentence once across the folders", () => {
    const plan = probePlan(voices, 7);
    expect(plan).toHaveLength(voices.length * PROBES.length);
    expect(new Set(plan.map(probeFile)).size).toBe(plan.length);
    expect(new Set(plan.map(p => `${p.voice} ${p.probe}`)).size).toBe(plan.length);
    for (let set = 1; set <= voices.length; set++) {
      const mine = plan.filter(p => p.set === set);
      expect(mine.map(p => p.probe).sort()).toEqual(PROBES.map(p => p.id));
      expect(new Set(mine.map(p => p.voice)).size).toBe(voices.length);
    }
    expect(probePlan(voices, 7)).toEqual(plan);
    expect(probePlan(voices, 8)).not.toEqual(plan);
  });
});

describe("the sheets", () => {
  const plan = probePlan(voices, 3);
  const named = voices.map(v => ({ ...v, name: v.candidate }));

  it("keep the answers and the voices from the listener, and the voices from the person who marks", () => {
    const heard = heardSheet(1, plan.map(p => p.clip));
    expectNoAnswers(heard);
    const marking = markingSheet(plan, { fake: false, failed: [] });
    for (const text of [heard, marking]) expect(text).toContain("[unsure]");
    expect(heard).not.toContain("question mark");
    expect(marking).toContain("A question mark alone is only punctuation");
    for (const v of voices) expect(marking).not.toContain(v.candidate);
    for (const p of PROBES) expect(marking.split(`| ${p.sent} | ${p.means} |`)).toHaveLength(voices.length + 1);
    expect(marking).toContain("Tone never changes a mark");
    expect(marking).toContain("They are not lines Maya says");
  });

  it("show a clip that was not made as not tested, and leave it out of the listener's folder", () => {
    const failed = [probeFile(plan[0])];
    const clips: Clip[] = plan.slice(1).map(p => ({ file: probeFile(p), samples: new Int16Array(10), sampleRate: 24_000 }));
    const dir = temp();
    writeProbeFolders(dir, plan, clips, new Date("2026-01-01T00:00:00Z"));
    expect(existsSync(join(dir, failed[0]))).toBe(false);
    const partial = readFileSync(join(dir, "listener-1", "what-i-heard.txt"), "utf8");
    expect(partial).not.toContain(`${plan[0].clip}:`);
    expect(partial).toContain("Folder: listener-1\n");
    expect(markingSheet(plan, { fake: false, failed }).match(/not made \| not made/g)).toHaveLength(1);
    expect(voicesSheet(plan, named, { seed: 3, fake: false, failed })).toContain(`${failed[0]} (not made)`);
  });
});

describe("the probe command, with the fake voice only", () => {
  it("writes blind listener folders, keeps the answers in the operator folder, and will not write over them", () => {
    const dir = join(temp(), "run");
    const made = run(["probe", "--dir", dir, "--fake", "--seed", "42"]);
    expect(made.status, made.stderr).toBe(0);
    expect(made.stdout).toContain("48 clips (fake voice) in 6 listener folders");
    expect(readdirSync(dir).sort()).toEqual([...voices.map((_, i) => `listener-${i + 1}`), "operator"]);
    const marking = readFileSync(join(dir, "operator", "1-how-to-mark.md"), "utf8");
    for (let set = 1; set <= voices.length; set++) {
      const folder = join(dir, `listener-${set}`);
      expect(readdirSync(folder).sort()).toEqual([...PROBES.map((_, i) => `clip-0${i + 1}.wav`), "what-i-heard.txt"]);
      const heard = readFileSync(join(folder, "what-i-heard.txt"), "utf8");
      expectNoAnswers(heard);
      expect(heard).not.toMatch(/seed|42/i);
      expect(heard).toContain(`Folder: listener-${set}\n`);
      expect(marking).toContain(`## listener-${set}\n`);
    }
    expect(readdirSync(join(dir, "operator")).sort()).toEqual(["1-how-to-mark.md", "2-voices-open-last.md"]);
    for (const f of readdirSync(join(dir, "operator"))) expect(readFileSync(join(dir, "operator", f), "utf8")).toContain("Fake voice");
    const again = run(["probe", "--dir", dir, "--fake"]);
    expect(again.status).toBe(2);
    expect(again.stderr).toContain("is not empty");
  }, 120_000);

  it("sends nothing and writes nothing without keys, and leaves a main test's folder alone", () => {
    const dir = join(temp(), "run");
    const refused = run(["probe", "--dir", dir]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("refused, nothing was sent");
    expect(existsSync(dir)).toBe(false);
    const main = temp();
    writeFileSync(join(main, "old-scores.csv"), "kept");
    expect(run(["probe", "--dir", main, "--fake", "--force"]).status).toBe(2);
    expect(readdirSync(main)).toEqual(["old-scores.csv"]);
  }, 120_000);
});
