import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LISTENER_RATE, seeded, toListenerRate, wav, type Clip, type VoiceUnderTest } from "./listening-test";

export interface Probe {
  id: string;
  topic: string;
  sent: string;
  means: string;
  wrong: string;
}

export const PROBES: readonly Probe[] = [
  { id: "p1", topic: "decimal with a zero", sent: "The number is 3.07.", means: "3 and 7 hundredths", wrong: "3.7, 3.70, 307" },
  { id: "p2", topic: "two decimals", sent: "Which is more, 0.5 or 0.15?", means: "5 tenths first, then 15 hundredths", wrong: "0.50 for 0.15, 5 or 15 with no point, the two swapped" },
  { id: "p3", topic: "dollars with a zero", sent: "The book costs $4.05.", means: "4 dollars and 5 cents", wrong: "$4.50, $4.15, $405, no money word" },
  { id: "p4", topic: "dollars, teen or ten", sent: "You have $13.15.", means: "13 dollars and 15 cents", wrong: "$30.15, $13.50, $30.50" },
  { id: "p5", topic: "time with a zero", sent: "The bus comes at 3:05.", means: "5 minutes after 3 o'clock", wrong: "3:50, 3:15, 3:25" },
  { id: "p6", topic: "start and end time", sent: "Class is from 2:45 to 4:15.", means: "starts at 2:45, ends at 4:15", wrong: "4:50, one time missing, the two swapped" },
  { id: "p7", topic: "two steps in order", sent: "Take 6 away from 14, then multiply by 3.", means: "14 minus 6 first, then times 3", wrong: "40 for 14, 6 minus 14, multiply first, a step missing" },
  { id: "p8", topic: "minus with decimals", sent: "What is 6.2 − 1.05?", means: "6 and 2 tenths, minus 1 and 5 hundredths", wrong: "6.2 to 1.05, no minus, 1.5, 1.50" },
];

export interface ProbeItem {
  set: number;
  clip: string;
  probe: string;
  voice: string;
}

export function probePlan(voices: readonly VoiceUnderTest[], seed: number): ProbeItem[] {
  const random = seeded(seed);
  const mixed = <T>(items: readonly T[]) => items.map(item => ({ item, at: random() })).sort((a, b) => a.at - b.at).map(x => x.item);
  const order = mixed(voices);
  return order.flatMap((_, set) => mixed(PROBES.map((p, i) => ({ probe: p.id, voice: order[(i + set) % order.length].key })))
    .map((x, i) => ({ set: set + 1, clip: `clip-0${i + 1}`, ...x })));
}

export const probeFile = (p: ProbeItem) => `listener-${p.set}/${p.clip}.wav`;

export function heardSheet(clips: readonly string[]): string {
  return [
    "WHAT I HEARD", "",
    "Play each clip in order. You may play it one more time. Then write down everything you heard.",
    "Write what the voice said, even if it sounds odd. Do not fix it and do not work out any answer.",
    "Write each number so nobody can take it for another one, and keep words such as dollars, cents, minus and point.",
    "If you are not sure, write your best guess and a question mark. If you could not tell, write: could not tell.",
    "Do only one folder, because all folders use the same sentences. Do not talk about the clips until everyone is done.", "",
    "Name:", "Listened on (speakers or headphones):", "",
    ...clips.map(c => `${c}:`), "",
    "How the voice sounded, if you want to say (this does not change the marks):", "",
  ].join("\n");
}

const FAKE = ["**Fake voice.** The clips are silence. This run proves the kit works, nothing about any real voice.", ""];

export function markingSheet(plan: readonly ProbeItem[], options: { fake: boolean; failed: readonly string[] }): string {
  const out = [
    "# Number listening check: how to mark", "", ...(options.fake ? FAKE : []),
    "Keep this folder from the listeners: it holds the answers. Mark every clip before you open `2-voices-open-last.md`.", "",
    "These sentences are made up to test hard numbers. They are not lines Maya says, and they do not change the score of the main listening test.", "",
    "Each listener folder needs two people: one on speakers, one on headphones. Give each a clean copy. Nobody does two folders.", "", "## Marks", "",
    "Compare only the meaning of what the listener wrote with \"Right only if it means\".", "",
    "- **Right**: every number, unit, sign and order has that meaning, however it is written. \"Five past three\", \"3:05\" and \"three oh five\" are all right for that bus time. Spelling and small words do not matter.",
    "- **Wrong**: any number, point, unit, sign or order is different, missing or added, or the listener could not tell.",
    "- **Ask**: the note can be read two ways, or has a question mark. Ask that listener once: \"Can you write that in other words?\" Do not give a hint or play the clip again. Still unclear is **wrong**.",
    "- **Tone never changes a mark.** A flat or odd voice with the right meaning is right. A warm, clear voice with a wrong number is wrong.", "",
  ];
  for (const set of [...new Set(plan.map(p => p.set))]) {
    out.push(`## listener-${set}`, "", "| Clip | Sent to the voice | Right only if it means | Wrong, for example | Speakers: right or wrong | Headphones: right or wrong |", "|---|---|---|---|---|---|");
    for (const item of plan.filter(p => p.set === set)) {
      const p = PROBES.find(x => x.id === item.probe)!;
      const mark = options.failed.includes(probeFile(item)) ? "not made" : "";
      out.push(`| ${item.clip} | ${p.sent} | ${p.means} | ${p.wrong} | ${mark} | ${mark} |`);
    }
    out.push("");
  }
  return out.join("\n");
}

export function voicesSheet(plan: readonly ProbeItem[], voices: readonly { key: string; name: string; voice: string }[], options: { seed: number; fake: boolean; failed: readonly string[] }): string {
  const out = [
    "# Number listening check: which voice was which", "", ...(options.fake ? FAKE : []),
    `Open this after every clip is marked. Seed ${options.seed}.`, "",
    `| Voice | ${PROBES.map(p => p.topic).join(" | ")} |`, `|---|${PROBES.map(() => "---|").join("")}`,
  ];
  for (const v of voices) {
    const cells = PROBES.map(p => {
      const file = probeFile(plan.find(x => x.voice === v.key && x.probe === p.id)!);
      return options.failed.includes(file) ? `${file} (not made)` : file;
    });
    out.push(`| ${v.name}, ${v.voice} | ${cells.join(" | ")} |`);
  }
  out.push("", "Look up the marks of each clip:", "",
    "- Right on speakers and headphones: the meaning came through both ways, for these two people.",
    "- Wrong on both: treat it as a voice that says that kind of number badly.",
    "- Wrong on one: ask a new person to hear that folder on the same device. Wrong again means it is a problem on that device.",
    "- Not heard or not made: not tested. Never count it as right.", "",
    "This check covers only the voices in the table. It does not cover the live voice (GPT-Live), which is not in this kit.", "");
  return out.join("\n");
}

export function writeProbeFolders(dir: string, plan: readonly ProbeItem[], clips: readonly Clip[], time: Date): void {
  for (const set of new Set(plan.map(p => p.set))) {
    const folder = join(dir, `listener-${set}`);
    mkdirSync(folder, { recursive: true });
    const made = plan.filter(p => p.set === set && clips.some(c => c.file === probeFile(p)));
    for (const item of made) {
      const clip = clips.find(c => c.file === probeFile(item))!;
      writeFileSync(join(dir, clip.file), wav(toListenerRate(clip.samples, clip.sampleRate), LISTENER_RATE));
      utimesSync(join(dir, clip.file), time, time);
    }
    writeFileSync(join(folder, "what-i-heard.txt"), heardSheet(made.map(p => p.clip)));
  }
}
