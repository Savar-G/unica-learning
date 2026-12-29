import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compareRecognition, comparisonReport, digest, inputId, KEY, LIMITS, recognitionInput, type RecognitionInput } from "@/lib/maya-recognition-eval";
import { joined, msOf, silence } from "../worker/maya-voice/device/sound";
import { wav } from "../worker/maya-voice/src/pcm";
import { RATE, spokenLine } from "../worker/maya-voice/src/rehearsal-speech";

const TAIL_MS = 3_000;

async function make(dir: string) {
  const sounds = new Map<string, Buffer>();
  const clips: RecognitionInput["clips"] = [];
  for (const { id, say } of KEY) {
    const parts: Int16Array[] = [];
    for (const s of say) parts.push(typeof s === "number" ? silence(s) : await spokenLine(s));
    const speech = joined(...parts);
    const sound = wav(joined(speech, silence(TAIL_MS)), RATE);
    const file = `${id}.wav`;
    sounds.set(file, sound);
    clips.push({ id, file, sha256: digest(sound), speechEndMs: Math.round(msOf(speech)) });
  }
  const input = recognitionInput(clips);
  mkdirSync(dir);
  for (const [file, sound] of sounds) writeFileSync(join(dir, file), sound);
  writeFileSync(join(dir, "recognition.json"), `${JSON.stringify(input, null, 1)}\n`);
  console.log(`Made ${clips.length} synthetic clips in ${dir}. Input id: ${inputId(input)}\nNo recognition ran.\n${LIMITS}`);
}

const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

const { positionals, values } = parseArgs({ allowPositionals: true, options: { dir: { type: "string" }, results: { type: "string", multiple: true } } });
if (positionals[0] === "make" && values.dir) await make(values.dir);
else if (positionals[0] === "score" && values.dir && values.results?.length === 2) {
  const input = json(join(values.dir, "recognition.json")) as RecognitionInput;
  const changed = input.clips.filter((c) => digest(readFileSync(join(values.dir!, c.file))) !== c.sha256);
  if (changed.length) throw new Error(`These clips changed after they were made: ${changed.map((c) => c.id).join(", ")}`);
  const comparison = compareRecognition(input, json(values.results[0]), json(values.results[1]));
  console.log(comparisonReport(comparison));
  if (!comparison.ok) process.exitCode = 1;
} else throw new Error("Use: make --dir <new folder>, or score --dir <folder> --results <file> --results <file>");
