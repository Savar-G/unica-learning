import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { newlyUnsafe } from "@/lib/maya-live-safety";
import type { Timers } from "./agent";
import { joinedLine, unfinished } from "@/lib/maya-live-line";
import { askReader, wordsAfter } from "./live-listen";

export const REST_MS = 1_500;
export const ALARM_MS = 4_000;
export const DRAIN_WAIT_MS = 8_000;
const READ_WAIT_MS = 12_000;
const EARLIER_LINES = 3;
const STEP_MS = 100;
export const KEEP_MS = 1_000;

interface Saying { text: string; counted: string; worry: boolean; from: number; to: number }

export interface OwedLine { text: string; at: number }

export interface ChildLine {
  readonly text: string;
  readonly worry: boolean;
  readonly at: number;
  readonly from: number;
  readonly to: number;
  doubt: boolean;
}

export interface ChildWordsHost {
  readonly timers: Timers;
  readonly reader: LiveReader | null;
  talking(): boolean;
  before(): string | null;
  answered(after: number, before: number): boolean;
  hide(text: string): string;
  line(line: ChildLine): void;
  judged(line: ChildLine, reading: LiveReading | null): Promise<void> | void;
  changed(): void;
  keep(): void;
}

export class ChildWords {
  private readonly sayings = new Map<string, Saying>();
  private rest = { text: "", worry: false, from: 0, to: 0 };
  private readonly lines = new Set<ChildLine>();
  private readonly failed: ChildLine[] = [];
  private owed: { line: ChildLine; earlier: string[] }[] = [];
  private readonly work = new Set<Promise<void>>();
  private readonly clocks = new Map<string, unknown>();
  private sealed = false;
  private last = -Infinity;
  private end = -Infinity;

  constructor(private readonly host: ChildWordsHost, private readonly past: string[]) {}

  get lastAt() { return this.last; }
  get heardTo() { return this.end; }
  get openTo() { return Math.min(...[this.rest, ...this.sayings.values()].filter((x) => x.text !== "" && (x === this.rest || this.fresh(x as Saying) !== "")).map((x) => x.to)); }
  get unjudged() { return this.lines.size > 0; }
  get open() { return this.rest.text !== "" || [...this.sayings.values()].some((s) => this.fresh(s) !== ""); }
  get worrying() { return this.rest.worry || [...this.sayings.values()].some((s) => s.worry) || [...this.lines].some((l) => l.worry || l.doubt); }
  get owes() { return this.owed.length > 0; }
  get unchecked(): OwedLine[] {
    return [...[...this.failed, ...this.lines].map(({ text, at }) => ({ text, at })), ...this.loose.map((text, i) => ({ text, at: this.past.length + i }))];
  }
  private get loose() { return [this.rest.text, ...[...this.sayings.values()].map((s) => this.fresh(s))].filter((text) => text !== ""); }

  inContext(worries: readonly ChildLine[]): string[] {
    const { loose } = this;
    const spots = [...worries, ...this.failed, ...this.lines].map((l) => l.at);
    if (loose.length) spots.push(this.past.length);
    return [...this.past.filter((_, i) => spots.some((at) => i <= at && i >= at - EARLIER_LINES)), ...loose];
  }

  partial(text: string, id = "", from = this.host.timers.now(), to?: number) {
    if (this.sealed || !text.trim()) return;
    this.last = this.host.timers.now();
    this.end = Math.max(this.end, to ?? from);
    for (const other of [...this.sayings.keys()]) if (other !== id && this.count(other)) this.commit();
    const saying = this.sayings.get(id) ?? { text: "", counted: "", worry: false, from, to: from };
    this.sayings.set(id, saying);
    saying.text = text.trim();
    if (to !== undefined) saying.to = Math.max(saying.to, to);
    this.clock(`saying ${id}`, ALARM_MS, () => { if (this.count(id)) this.commit(); });
    if (this.rest.text) this.clock("rest", REST_MS, () => this.commit());
    if (!this.clocks.has("keep")) this.clock("keep", KEEP_MS, () => { if (this.open) this.host.keep(); });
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
    this.stop(`saying ${id}`);
    const words = trimmed(saying?.counted ? wordsAfter(text, saying.counted) : text) || (saying?.worry ? this.fresh(saying) : "");
    if (!words) return;
    this.add(words, saying?.worry ?? false, saying?.from ?? from, Math.max(saying?.to ?? from, to ?? saying?.to ?? from));
    if (!this.host.talking() || !unfinished(this.rest.text)) return this.commit();
    this.clock("rest", REST_MS, () => this.commit());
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
      return { line: { text, worry: newlyUnsafe(earlier, text), at, from: 0, to: 0, doubt: true }, earlier };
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
    for (const name of [...this.clocks.keys()]) this.stop(name);
  }

  private fresh(saying: Saying) { return trimmed(saying.counted ? wordsAfter(saying.text, saying.counted) : saying.text); }

  private sounds(text: string) { return newlyUnsafe(this.past.slice(-EARLIER_LINES), text); }

  private add(words: string, worry: boolean, from: number, to: number) {
    if (this.rest.text && !words.startsWith("-") && this.host.answered(this.rest.from, from)) this.commit();
    const text = joinedLine(this.rest.text, words)?.trim() ?? `${this.rest.text} ${words}`.trim();
    this.rest = { text, worry: this.rest.worry || worry || this.sounds(text), from: this.rest.text ? this.rest.from : from, to: Math.max(this.rest.to, to) };
  }

  private count(id: string): boolean {
    this.stop(`saying ${id}`);
    const saying = this.sayings.get(id);
    const words = saying ? this.fresh(saying) : "";
    if (!saying || !words) return false;
    this.add(words, saying.worry, saying.from, saying.to);
    saying.counted = saying.text;
    saying.worry = false;
    return true;
  }

  private commit() {
    this.stop("rest");
    const { text, worry, from, to } = this.rest;
    this.rest = { text: "", worry: false, from: 0, to: 0 };
    if (!text) return;
    const earlier = this.past.slice(-EARLIER_LINES);
    const before = this.host.before();
    const line: ChildLine = { text, worry: worry || this.sounds(text), at: this.past.length, from, to, doubt: false };
    this.past.push(text);
    this.lines.add(line);
    this.host.line(line);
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
  private clock(name: string, ms: number, run: () => void) {
    this.stop(name);
    this.clocks.set(name, this.host.timers.set(ms, () => { this.clocks.delete(name); run(); }));
  }
  private stop(name: string) {
    const held = this.clocks.get(name);
    if (held !== undefined) this.host.timers.clear(held);
    this.clocks.delete(name);
  }
}

const trimmed = (text: string) => text.replace(/^[\s,.;]+/, "").trim();
