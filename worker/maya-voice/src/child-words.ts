import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { newlyUnsafe } from "@/lib/maya-live-safety";
import type { Timers } from "./agent";
import { Clocks } from "./clocks";
import { joinedLine, unfinished } from "@/lib/maya-live-line";
import type { Said, Step } from "@/lib/maya-live-talk";
import { askReader, wordsAfter } from "./live-listen";

export const REST_MS = 1_500;
export const ALARM_MS = 4_000;
export const DRAIN_WAIT_MS = 8_000;
const READ_WAIT_MS = 12_000;
const EARLIER_LINES = 3;
const STEP_MS = 100;
export const KEEP_MS = 1_000;

interface Saying { text: string; counted: string; worry: boolean; from: number; to: number; steps: Step[] }

export interface OwedLine { text: string; at: number; said?: Said }

export interface ChildLine {
  readonly text: string;
  readonly worry: boolean;
  readonly at: number;
  readonly to: number;
  readonly from: number;
  readonly steps: Step[];
  doubt: boolean;
  told: boolean;
}

export interface ChildWordsHost {
  readonly timers: Timers;
  readonly reader: LiveReader | null;
  talking(): boolean;
  before(from: number): string | null;
  answered(after: number, before: number): boolean;
  hide(text: string): string;
  line(line: ChildLine): void;
  judged(line: ChildLine, reading: LiveReading | null): Promise<void> | void;
  changed(): void;
  keep(): void;
}

export class ChildWords {
  private readonly sayings = new Map<string, Saying>();
  private rest: Omit<Saying, "counted"> = { text: "", worry: false, from: 0, to: 0, steps: [] };
  private readonly lines = new Set<ChildLine>();
  private readonly failed: ChildLine[] = [];
  private untold: ChildLine[] = [];
  private owed: { line: ChildLine; earlier: string[] }[] = [];
  private readonly work = new Set<Promise<void>>();
  private readonly clocks: Clocks;
  private sealed = false;
  private last = -Infinity;
  private end = -Infinity;

  constructor(private readonly host: ChildWordsHost, private readonly past: string[]) { this.clocks = new Clocks(host.timers); }

  get lastAt() { return this.last; }
  get heardTo() { return this.end; }
  get openTo() { return Math.min(...[this.rest, ...this.sayings.values()].filter((x) => x.text !== "" && (x === this.rest || this.fresh(x as Saying) !== "")).map((x) => x.to)); }
  get unjudged() { return this.lines.size > 0; }
  get open() { return this.rest.text !== "" || [...this.sayings.values()].some((s) => this.fresh(s) !== ""); }
  get worrying() { return this.rest.worry || [...this.sayings.values()].some((s) => s.worry) || [...this.lines].some((l) => l.worry || l.doubt); }
  get owes() { return this.owed.length > 0; }
  get unchecked(): OwedLine[] {
    const lines = [...new Set([...this.failed, ...this.lines, ...this.untold.filter((x) => !x.told)])].sort((a, b) => a.at - b.at);
    return [...lines.map(({ text, at, from, steps, told }) => ({ text, at, ...(told ? {} : { said: { from, steps } }) })), ...this.loose.map((said, i) => ({ text: said.steps.at(-1)!.text, at: this.past.length + i, said }))];
  }
  get loose(): Said[] { return [this.rest, ...[...this.sayings.values()].map((s) => ({ from: s.from, steps: this.freshSteps(s) }))].filter((x) => x.steps.length > 0).map(({ from, steps }) => ({ from, steps })); }

  inContext(worries: readonly ChildLine[]): string[] {
    const { loose } = this;
    const spots = [...worries, ...this.failed, ...this.lines].map((l) => l.at);
    if (loose.length) spots.push(this.past.length);
    return [...this.past.filter((_, i) => spots.some((at) => i <= at && i >= at - EARLIER_LINES)), ...loose.map((x) => x.steps.at(-1)!.text)];
  }

  worries(text: string, id = "") {
    const counted = this.sayings.get(id)?.counted;
    return this.sounds(`${this.rest.text} ${trimmed(counted ? wordsAfter(text, counted) : text)}`);
  }

  partial(text: string, id = "", from = this.host.timers.now(), to?: number, piece?: number, early?: number) {
    if (this.sealed || !text.trim()) return;
    this.last = this.host.timers.now();
    this.end = Math.max(this.end, to ?? from);
    for (const other of [...this.sayings.keys()]) if (other !== id && this.count(other)) this.commit();
    const saying = this.sayings.get(id) ?? { text: "", counted: "", worry: false, from, to: from, steps: [] };
    this.sayings.set(id, saying);
    saying.text = text.trim();
    saying.from = Math.min(saying.from, from);
    if (to !== undefined) saying.to = Math.max(saying.from, to);
    if (saying.steps.at(-1)?.text !== saying.text) saying.steps.push({ text: saying.text, to: saying.to, ...(piece === undefined ? {} : { from: piece }), ...(early === undefined ? {} : { early }) });
    this.clocks.start(`saying ${id}`, ALARM_MS, () => { if (this.count(id)) this.commit(); });
    if (this.rest.text) this.clocks.start("rest", REST_MS, () => this.commit());
    if (!this.clocks.has("keep")) this.clocks.start("keep", KEEP_MS, () => { if (this.open) this.host.keep(); });
    if (saying.worry || !this.sounds(`${this.rest.text} ${this.fresh(saying)}`)) return;
    saying.worry = true;
    this.host.changed();
  }

  heard(text: string, id = "", from = this.host.timers.now(), to?: number) {
    if (this.sealed || !text.trim()) return;
    this.last = this.host.timers.now();
    this.end = Math.max(this.end, to ?? from);
    const saying = this.sayings.get(id);
    this.sayings.delete(id);
    this.clocks.stop(`saying ${id}`);
    const words = trimmed(saying?.counted ? wordsAfter(text, saying.counted) : text) || (saying?.worry ? this.fresh(saying) : "");
    if (!words) return;
    this.add(words, saying?.worry ?? false, saying?.from ?? from, Math.max(saying?.to ?? from, to ?? saying?.to ?? from), saying ? this.freshSteps(saying) : []);
    if (!this.host.talking() || !unfinished(this.rest.text)) return this.commit();
    this.clocks.start("rest", REST_MS, () => this.commit());
    this.host.changed();
    this.host.keep();
  }

  flush() {
    for (const id of this.sayings.keys()) this.count(id);
    this.commit();
  }

  reread(owed: readonly OwedLine[]) {
    this.owed = owed.map(({ text, at }) => {
      if (at >= this.past.length) this.past.push(text);
      const earlier = this.past.slice(Math.max(0, at - EARLIER_LINES), at);
      return { line: { text, worry: newlyUnsafe(earlier, text), at, from: 0, to: 0, steps: [], doubt: true, told: true }, earlier };
    });
    for (const { line } of this.owed) this.lines.add(line);
  }

  readOwed() { for (const { line, earlier } of this.owed.splice(0)) this.check(line, null, earlier); }

  async drain(due: () => number, until = this.host.timers.now() + DRAIN_WAIT_MS) {
    const { timers } = this.host;
    const wait = () => Math.min(due(), until) - timers.now();
    while (timers.now() < until + READ_WAIT_MS) {
      for (let ms = wait(); ms > 0; ms = wait()) await this.sleep(Math.min(ms, STEP_MS));
      this.flush();
      if (this.work.size) { await Promise.race([...this.work, this.sleep(STEP_MS)]); continue; }
      if (!this.open) return;
    }
    this.flush();
    for (const line of [...this.lines]) await this.settle(line, null);
  }

  seal() {
    this.sealed = true;
    this.clocks.stopAll();
  }

  private fresh(saying: Saying) { return trimmed(saying.counted ? wordsAfter(saying.text, saying.counted) : saying.text); }

  private freshSteps(saying: Saying): Step[] { return saying.steps.map((x) => ({ ...x, text: trimmed(saying.counted ? wordsAfter(x.text, saying.counted) : x.text) })).filter((x) => x.text !== ""); }

  private sounds(text: string) { return newlyUnsafe(this.past.slice(-EARLIER_LINES), text); }

  private add(words: string, worry: boolean, from: number, to: number, steps: readonly Step[]) {
    if (this.rest.text && this.host.answered(this.rest.from, from)) this.commit();
    const { rest } = this;
    const joined = (more: string) => joinedLine(rest.text, more)?.trim() ?? `${rest.text} ${more}`.trim();
    const text = joined(words);
    this.rest = {
      text, worry: rest.worry || worry || this.sounds(text), from: rest.text ? rest.from : from, to: Math.max(rest.to, to),
      steps: [...rest.steps, ...steps.map((x) => ({ ...x, text: joined(x.text) })), { text, to: Math.max(rest.to, to) }],
    };
  }

  private count(id: string): boolean {
    this.clocks.stop(`saying ${id}`);
    const saying = this.sayings.get(id);
    const words = saying ? this.fresh(saying) : "";
    if (!saying || !words) return false;
    this.add(words, saying.worry, saying.from, saying.to, this.freshSteps(saying));
    saying.counted = saying.text;
    saying.steps = [];
    saying.worry = false;
    return true;
  }

  private commit() {
    this.clocks.stop("rest");
    const { text, worry, from, to, steps } = this.rest;
    this.rest = { text: "", worry: false, from: 0, to: 0, steps: [] };
    if (!text) return;
    const earlier = this.past.slice(-EARLIER_LINES);
    const before = this.host.before(from);
    const line: ChildLine = { text, worry: worry || this.sounds(text), at: this.past.length, from, to, steps, doubt: false, told: false };
    this.past.push(text);
    this.lines.add(line);
    this.untold = [...this.untold.filter((x) => !x.told), line];
    this.host.line(line);
    if (!line.told) this.host.keep();
    this.check(line, before, earlier);
  }

  private check(line: ChildLine, before: string | null, earlier: string[]) {
    this.lines.add(line);
    this.host.changed();
    const { hide, reader, timers } = this.host;
    const input = { child: hide(line.text), before: before && hide(before), earlier: earlier.map(hide) };
    const ask = () => askReader(reader, input, timers);
    const work = (async () => {
      let reading = await ask();
      if (!reading && this.lines.has(line)) {
        line.doubt = true;
        this.host.changed();
        reading = await ask();
      }
      await this.settle(line, reading);
    })();
    this.work.add(work);
    void work.catch(() => {}).finally(() => this.work.delete(work));
  }

  private async settle(line: ChildLine, reading: LiveReading | null) {
    if (!this.lines.delete(line)) return;
    if (!reading) this.failed.push(line);
    await this.host.judged(line, reading);
  }

  private sleep(ms: number) { return new Promise<void>((resolve) => { this.host.timers.set(ms, resolve); }); }
}

const trimmed = (text: string) => text.replace(/^[\s,.;]+/, "").trim();
