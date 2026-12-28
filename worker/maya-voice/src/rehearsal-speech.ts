import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const RATE = 24_000;
const QUIET = 450;
const SHORTEST_MS = 200;
const PCM = 1;
const EXTENSIBLE = 65_534;
const exec = promisify(execFile);

const WINDOWS_SPEECH = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female, [System.Speech.Synthesis.VoiceAge]::Adult, 0, [System.Globalization.CultureInfo]::GetCultureInfo('en-US'))
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${RATE}, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voice.SetOutputToWaveFile($env:MAYA_LINE_FILE, $format)
$voice.Speak($env:MAYA_LINE_TEXT)
$voice.Dispose()
`;

export interface SpeechCommand { file: string; args: string[]; env: Record<string, string> }

export function speechCommand(platform: string, text: string, wav: string): SpeechCommand {
  if (platform === "darwin") return { file: "say", args: ["-v", "Samantha", "-o", wav, `--data-format=LEI16@${RATE}`, text], env: {} };
  if (platform === "win32") {
    const encoded = Buffer.from(WINDOWS_SPEECH, "utf16le").toString("base64");
    return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], env: { MAYA_LINE_FILE: wav, MAYA_LINE_TEXT: text } };
  }
  throw new Error("A rehearsal needs the computer voice of Windows or macOS.");
}

export function readSpeech(wav: Buffer): Int16Array {
  if (wav.length < 12 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") throw new Error("The computer voice did not make a WAV file.");
  let format: string | null = null;
  for (let at = 12; at + 8 <= wav.length;) {
    const kind = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = wav.subarray(at + 8, at + 8 + size);
    if (kind === "fmt " && body.length >= 16) {
      const code = body.readUInt16LE(0);
      format = `${code === EXTENSIBLE ? PCM : code}/${body.readUInt16LE(2)}/${body.readUInt32LE(4)}/${body.readUInt16LE(14)}`;
    }
    if (kind === "data") {
      if (format !== `${PCM}/1/${RATE}/16`) throw new Error(`The computer voice must make 16-bit mono sound at ${RATE} Hz.`);
      const pcm = new Int16Array(new Uint8Array(body.subarray(0, body.length & ~1)).buffer);
      let end = pcm.length;
      while (end > 0 && Math.abs(pcm[end - 1]) <= QUIET) end--;
      if (end * 1000 < SHORTEST_MS * RATE) throw new Error("The computer voice made no sound.");
      return pcm.subarray(0, end);
    }
    at += 8 + size + (size & 1);
  }
  throw new Error("The computer voice made a WAV file with no sound in it.");
}

export async function spokenLine(text: string): Promise<Int16Array> {
  const dir = await mkdtemp(join(tmpdir(), "maya-rehearsal-"));
  try {
    const file = join(dir, "line.wav");
    const command = speechCommand(process.platform, text, file);
    await exec(command.file, command.args, { env: { ...process.env, ...command.env }, windowsHide: true, timeout: 60_000 });
    return readSpeech(await readFile(file));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
