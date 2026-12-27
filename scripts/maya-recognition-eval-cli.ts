import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compareRecognition, comparisonReport, digest, inputId, KEY, LIMITS, recognitionInput, type RecognitionInput } from "@/lib/maya-recognition-eval";

const RATE = 24_000;
const TAIL_MS = 3_000;
const QUIET = 450;
const WINDOWS_VOICE = `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SetOutputToWaveFile($env:CLIP_FILE, (New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${RATE}, 'Sixteen', 'Mono')))
$s.Speak($env:CLIP_TEXT)
$s.Dispose()`;

function spoken(text: string, file: string): Int16Array {
  if (process.platform === "darwin") execFileSync("say", ["-v", "Samantha", "-o", file, `--data-format=LEI16@${RATE}`, text]);
  else if (process.platform === "win32") execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_VOICE], { env: { ...process.env, CLIP_FILE: file, CLIP_TEXT: text } });
  else throw new Error("Making clips needs the built-in computer voice of macOS or Windows.");
  const wav = readFileSync(file);
  const at = wav.indexOf("data");
  const bytes = wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
  const pcm = new Int16Array(new Uint8Array(bytes.subarray(0, bytes.length & ~1)).buffer);
  let end = pcm.length;
  while (end > 0 && Math.abs(pcm[end - 1]) <= QUIET) end--;
  if (!end) throw new Error("The computer voice made no sound.");
  return pcm.subarray(0, end);
}

function wavOf(parts: readonly Int16Array[]): Buffer {
  const data = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const silence = (ms: number) => new Int16Array(Math.round((ms * RATE) / 1000));

function make(dir: string) {
  mkdirSync(dir);
  const work = mkdtempSync(join(tmpdir(), "maya-recognition-"));
  try {
    const input = recognitionInput(KEY.map((k) => {
      const parts = k.say.map((s) => (typeof s === "number" ? silence(s) : spoken(s, join(work, "part.wav"))));
      const wav = wavOf([...parts, silence(TAIL_MS)]);
      const file = `${k.id}.wav`;
      writeFileSync(join(dir, file), wav);
      return { id: k.id, file, sha256: digest(wav), speechEndMs: Math.round((parts.reduce((n, p) => n + p.length, 0) * 1000) / RATE) };
    }));
    writeFileSync(join(dir, "recognition.json"), `${JSON.stringify(input, null, 1)}\n`);
    console.log(`Made ${input.clips.length} synthetic clips in ${dir}. Input id: ${inputId(input)}\nNo recognition ran.\n${LIMITS}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

const { positionals, values } = parseArgs({ allowPositionals: true, options: { dir: { type: "string" }, results: { type: "string", multiple: true } } });
if (positionals[0] === "make" && values.dir) make(values.dir);
else if (positionals[0] === "score" && values.dir && values.results?.length === 2) {
  const input = json(join(values.dir, "recognition.json")) as RecognitionInput;
  const changed = input.clips.filter((c) => digest(readFileSync(join(values.dir!, c.file))) !== c.sha256);
  if (changed.length) throw new Error(`These clips changed after they were made: ${changed.map((c) => c.id).join(", ")}`);
  const comparison = compareRecognition(input, json(values.results[0]), json(values.results[1]));
  console.log(comparisonReport(comparison));
  if (!comparison.ok) process.exitCode = 1;
} else throw new Error("Use: make --dir <new folder>, or score --dir <folder> --results <file> --results <file>");
