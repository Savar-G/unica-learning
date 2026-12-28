import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { randomInt } from "node:crypto";
import { initializeLogger } from "@livekit/agents";
import {
  blindPlan,
  CANDIDATES,
  kitConfig,
  makeVoice,
  MIN_LISTENERS,
  operatorReport,
  readAnswers,
  renderLine,
  score,
  SENTENCES,
  sentenceProblems,
  writeListenerFolder,
  type Answer,
  type Clip,
  type Measure,
  type PlanItem,
  type VoiceUnderTest,
} from "./listening-test";
import { markingSheet, probeFile, probePlan, PROBES, voicesSheet, writeProbeFolders } from "./listening-probes";

interface Key {
  seed: number;
  fake: boolean;
  madeAt: string;
  voices: (VoiceUnderTest & { name: string; route: string })[];
  plan: PlanItem[];
}

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 && i + 1 < args.length ? args[i + 1] : undefined;
};
const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

function folder(): string {
  const dir = option("dir");
  if (!dir) fail("--dir <folder> is required");
  return resolve(dir!);
}

function readKey(dir: string): Key {
  const path = join(dir, "operator", "key-do-not-open.json");
  if (!existsSync(path)) fail(`no key in ${dir}: run make first`);
  return JSON.parse(readFileSync(path, "utf8")) as Key;
}

function setup() {
  const candidates = option("candidates")?.split(",").map(s => s.trim()).filter(Boolean);
  const config = kitConfig(process.env, { fake: flag("fake"), candidates });
  if (!config.ok) return fail(`refused, nothing was sent:\n- ${config.problems.join("\n- ")}\nUse --fake to run the kit with no key.`);
  const seed = option("seed") ? Number(option("seed")) : randomInt(1, 2 ** 31);
  if (!Number.isSafeInteger(seed)) fail("--seed must be a whole number");
  const timeoutMs = option("timeout-ms") ? Number(option("timeout-ms")) : 30_000;
  return { config, seed, timeoutMs };
}

async function make() {
  const dir = folder();
  if (existsSync(dir) && readdirSync(dir).length) {
    if (!existsSync(join(dir, "operator", "key-do-not-open.json"))) fail(`${dir} is not empty and holds no listening test; use an empty folder`);
    if (!flag("force")) fail(`${dir} already holds a test; use another folder, or --force to replace it`);
  }
  const problems = sentenceProblems();
  if (problems.length) fail(`the sentences are not Maya's lines any more:\n${problems.join("\n")}`);
  const { config, seed, timeoutMs } = setup();
  const plan = blindPlan(config.voices, seed);
  const measures: Measure[] = [];
  const clips: Clip[] = [];
  for (const v of config.voices) {
    const voice = await makeVoice(v, config);
    try {
      for (const item of plan.filter(p => p.voice === v.key)) {
        const s = SENTENCES.find(x => x.id === item.sentence)!;
        const text = item.part === "voice" ? s.spoken : s.written;
        const r = await renderLine(voice, text, { timeoutMs });
        clips.push({ file: item.file, samples: r.samples, sampleRate: r.sampleRate });
        measures.push({
          voice: v.key, part: item.part, sentence: s.id, timedWords: r.timedWords, startedWords: r.startedWords, matched: r.matched, expected: r.expected, firstAudioMs: r.firstAudioMs,
          audioMs: Math.round((r.samples.length / r.sampleRate) * 1000), error: r.error, timedText: r.timed.map(t => t.text.trim()).join(" "),
        });
        process.stdout.write(r.error ? `\n${item.file} error: ${r.error}\n` : ".");
      }
    } finally {
      await voice.close();
    }
  }
  const key: Key = {
    seed, fake: config.fake, madeAt: new Date().toISOString(), plan,
    voices: config.voices.map(v => { const c = CANDIDATES.find(x => x.id === v.candidate)!; return { ...v, name: c.name, route: c.route }; }),
  };
  if (flag("force")) rmSync(dir, { recursive: true, force: true });
  const operator = join(dir, "operator");
  const listener = join(dir, "listener");
  mkdirSync(operator, { recursive: true });
  writeListenerFolder(listener, plan, clips, { random: () => randomInt(2 ** 31) / 2 ** 31, time: new Date("2026-01-01T00:00:00Z") });
  writeFileSync(join(operator, "key-do-not-open.json"), `${JSON.stringify(key, null, 2)}\n`);
  writeFileSync(join(operator, "measures.json"), `${JSON.stringify(measures, null, 2)}\n`);
  writeFileSync(join(operator, "operator-report.md"), operatorReport(key, measures));
  const errors = measures.filter(m => m.error).length;
  console.log(`\n${plan.length} files${config.fake ? " (fake voice)" : ""}.\nGive listeners only ${listener}.\nKeep ${operator} from them until they are done.${errors ? `\n${errors} files had errors; see operator-report.md.` : ""}`);
  if (errors) process.exitCode = 1;
}

async function probe() {
  const dir = folder();
  if (existsSync(dir) && readdirSync(dir).length) fail(`${dir} is not empty; use an empty folder`);
  const { config, seed, timeoutMs } = setup();
  const plan = probePlan(config.voices, seed);
  const clips: Clip[] = [];
  const failed: string[] = [];
  for (const v of config.voices) {
    const voice = await makeVoice(v, config);
    try {
      for (const item of plan.filter(p => p.voice === v.key)) {
        const file = probeFile(item);
        const r = await renderLine(voice, PROBES.find(p => p.id === item.probe)!.sent, { timeoutMs });
        const error = r.error ?? (r.samples.length ? null : "no audio");
        if (error) failed.push(file);
        else clips.push({ file, samples: r.samples, sampleRate: r.sampleRate });
        process.stdout.write(error ? `\n${file} error: ${error}\n` : ".");
      }
    } finally {
      await voice.close();
    }
  }
  const voices = config.voices.map(v => ({ ...v, name: CANDIDATES.find(c => c.id === v.candidate)!.name }));
  const operator = join(dir, "operator");
  mkdirSync(operator, { recursive: true });
  writeProbeFolders(dir, plan, clips, new Date("2026-01-01T00:00:00Z"));
  writeFileSync(join(operator, "1-how-to-mark.md"), markingSheet(plan, { fake: config.fake, failed }));
  writeFileSync(join(operator, "2-voices-open-last.md"), voicesSheet(plan, voices, { seed, fake: config.fake, failed }));
  console.log(`\n${clips.length} clips${config.fake ? " (fake voice)" : ""} in ${config.voices.length} listener folders.\nGive each listener a copy of one listener folder only.\nKeep ${operator} from them.${failed.length ? `\nNot made: ${failed.join(", ")}.` : ""}`);
  if (failed.length) process.exitCode = 1;
}

interface Letters {
  part: "voice" | "math";
  sentence: string;
  letters: string[];
}

async function record() {
  const dir = folder();
  const listener = option("listener")?.trim() ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(listener)) fail("--listener <name>: letters, digits, spaces, '_' or '-', at most 40");
  if (!existsSync(join(dir, "letters.json"))) fail(`no letters.json in ${dir}: pass the listener folder that make wrote`);
  const sheet = JSON.parse(readFileSync(join(dir, "letters.json"), "utf8")) as Letters[];
  const path = join(dir, "answers", `${listener}.csv`);
  if (existsSync(path)) fail(`${path} already exists; each listener answers once`);
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const rows = ["listener,part,sentence,favourite,misread"];
  const ask = async (question: string, ok: (a: string) => boolean): Promise<string> => {
    for (;;) {
      process.stdout.write(question);
      const next = await lines.next();
      if (next.done) { rl.close(); return fail("\nThe answers ended before the last sentence; nothing was saved."); }
      const a = String(next.value).trim().toUpperCase();
      if (ok(a)) return a;
      console.log("Please answer with the letters shown.");
    }
  };
  for (const part of ["voice", "math"] as const) {
    console.log(part === "voice" ? "\nPart 1: your favourite voice for each sentence." : "\nPart 2: which files read the math wrong?");
    for (const s of SENTENCES.filter(x => part === "voice" || x.math)) {
      const letters = sheet.find(l => l.part === part && l.sentence === s.id)?.letters ?? [];
      if (!letters.length) { rl.close(); fail(`letters.json has no letters for ${part} ${s.id}`); }
      console.log(`\n${part === "voice" ? s.id : `m${s.id.slice(1)}`} (${letters.join(", ")}): "${s.spoken}"`);
      const within = (a: string) => a.split(/[^A-Z]+/).filter(Boolean).every(l => letters.includes(l));
      const favourite = part === "voice" ? await ask("Favourite letter: ", a => letters.includes(a)) : "";
      const misread = await ask("Letters that said a word wrong (blank for none): ", within);
      rows.push(`${listener},${part},${s.id},${favourite},${misread.split(/[^A-Z]+/).filter(Boolean).join(" ")}`);
    }
  }
  rl.close();
  mkdirSync(join(dir, "answers"), { recursive: true });
  writeFileSync(path, `${rows.join("\n")}\n`);
  console.log(`\nSaved ${path}.`);
}

function scoreCommand() {
  const dir = folder();
  const key = readKey(dir);
  const measures = JSON.parse(readFileSync(join(dir, "operator", "measures.json"), "utf8")) as Measure[];
  const answersDir = resolve(option("answers") ?? join(dir, "listener", "answers"));
  const files = existsSync(answersDir) ? readdirSync(answersDir).filter(f => f.endsWith(".csv")) : [];
  if (!files.length) fail(`no answers in ${answersDir}`);
  const answers: Answer[] = [];
  for (const f of files) {
    const r = readAnswers(readFileSync(join(answersDir, f), "utf8"), key.plan, f.replace(/\.csv$/, ""));
    if (r.problems.length) fail(`${f}:\n- ${r.problems.join("\n- ")}`);
    answers.push(...r.answers);
  }
  const result = score(key.plan, answers, measures);
  if (!result.ok) return fail(`not scored, the answers are not complete:\n- ${result.problems.join("\n- ")}`);
  const name = (k: string) => { const v = key.voices.find(x => x.key === k)!; return `${v.name}, ${v.voice}`; };
  const out = ["# Listening test: results", ""];
  if (key.fake) out.push("**Fake voice.** These results test the kit only.", "");
  out.push(`Listeners: ${result.listeners.join(", ")}. A voice passes when at least ${Math.ceil((result.listeners.length * 2) / 3)} of ${result.listeners.length} listeners chose it most often, no listener marked a misread on its math lines, and its word timings matched every word of s04. No voice passes with fewer than ${MIN_LISTENERS} listeners.`, "");
  out.push(`| Voice | ${result.listeners.map(l => `${l} (favourites)`).join(" | ")} | First choice of | Math misreads | Word timings on s04 | Files with timed words | Pass |`);
  out.push(`|---|${result.listeners.map(() => "---|").join("")}---|---|---|---|---|`);
  for (const v of result.voices) out.push(`| ${name(v.voice)} | ${result.listeners.map(l => v.favourites[l]).join(" | ")} | ${v.firstChoiceOf.join(", ") || "-"} | ${v.mathMisreads} | ${v.wordTimingsOnCheck ? "yes" : "no"} | ${v.timedFiles} | ${v.pass ? "yes" : "no"} |`);
  const passed = result.voices.filter(v => v.pass).map(v => name(v.voice));
  out.push("", passed.length ? `Passed: ${passed.join("; ")}.` : "No voice passed.", "");
  writeFileSync(join(dir, "operator", "results.md"), `${out.join("\n")}\n`);
  console.log(out.join("\n"));
}

initializeLogger({ pretty: true, level: "warn" });
if (command === "make") await make();
else if (command === "probe") await probe();
else if (command === "record") await record();
else if (command === "score") scoreCommand();
else fail("usage: npm run voice:listen -- make|probe|record|score --dir <folder> [options] (see worker/maya-voice/src/listening-cli.ts)");
