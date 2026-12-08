// The launch bars of UNI-305 and the report every run prints. A run fails when any cell (band, child type, seed) misses
// a bar, a fixed answer sequence gives another result, or the random-child rule check finds a broken rule. Each failure
// names the band, the child type, the levels its children's frontiers are on (and which of them have real structure),
// the seed and the measure. The report says which levels run on real structure and which are still invented.
import type { ChildType } from "./child";
import { BANDS, CHILD_TYPES, levelsOf } from "./child";
import { fixedSequenceFailures, fuzzFailures, FIXED_SEQUENCES } from "./checks";
import { LEVELS, MOST_ON_KEY, MOST_ON_OTHER, launchLadder, type SimLadder, type SimLevelSource } from "./ladder";
import { CLEAR_IN_ERROR, KEY_BANDS, cellsFor, inventedSetup, simSetup, type Cell, type CellStats } from "./simulate";

const ON_TRACK: readonly ChildType[] = ["on-track", "on-track-mid", "on-track-late"];
const byType = <T>(of: (type: ChildType) => T) => Object.fromEntries(CHILD_TYPES.map((type) => [type, of(type)])) as Record<ChildType, T>;

export const LAUNCH_BARS = {
  /** At least this share starts at most 1 topic above the true start. */
  within1: 0.9,
  /** At most this share starts 3 or more topics above it. */
  high3: 0.06,
  /** At least this share starts no more than 3 topics below it. */
  low3: byType((type) => (type === "ahead-1-3" ? 0.86 : type === "slip-prone" ? 0.83 : 0.89)),
  medianQuestions: byType((type) => (ON_TRACK.includes(type) ? 33 : 38)),
  p95Questions: 44,
  earlySign: 0.25,
  /** At most this share of children 1 to 3 topics short of the top reads "clear". */
  clearInError: 0.1,
};

/** The six limits UNI-305 states with the bars. Every run prints them. */
export const STATED_LIMITS: readonly string[] = [
  "A smooth frontier. If a child's accuracy falls slowly, the test starts too high.",
  "Gaps below the frontier. The test sees a gap only at a key topic or at a builds-on topic of the start. A level skipped by a 2-level jump is not asked at all.",
  "Levels 7 and up depend on how accurate a mastered child is on the test rows. The fix is in the bank: test rows, key topics first, that a mastered child gets right about 9 times in 10.",
  "Uneven children and tired children.",
  'Children 4 or more levels ahead: 37% reach the safety net in the simulation and read "early sign". A start that is too low is not corrected by the books.',
  'Test rows show less than the sheets ask. The report says "passed the test questions", not "mastered", for a topic the child only met in the test.',
];

/** The q-quantile of the values counted in `counts` (`counts[n]` values equal n), with numpy's linear interpolation. */
export function percentile(counts: readonly number[], q: number): number {
  const total = counts.reduce((sum, n) => sum + n, 0);
  const at = q * (total - 1);
  const valueAt = (rank: number) => {
    let seen = 0;
    for (const [value, n] of counts.entries()) {
      seen += n;
      if (rank < seen) return value;
    }
    return counts.length - 1;
  };
  const low = valueAt(Math.floor(at));
  return low + (valueAt(Math.ceil(at)) - low) * (at - Math.floor(at));
}

export const median = (counts: readonly number[]) => percentile(counts, 0.5);

const share = (n: number, cell: Cell) => n / cell.children;
const percent = (x: number) => `${(x * 100).toFixed(1)}%`;
const bar = (x: number) => `${Math.round(x * 100)}%`;
/** The levels (from 1) a cell's children have their frontier on: Level 12 for the Clear-in-error check. */
export function cellLevels(cell: Cell): [number, number] {
  return cell.kind === CLEAR_IN_ERROR ? [LEVELS, LEVELS] : levelsOf(cell.kind, cell.band);
}

const span = ([low, high]: readonly [number, number]) => (low === high ? `Level ${low}` : `Levels ${low}-${high}`);

/**
 * "band G3-7 (Grades 3-7), child type behind-1, Levels 2-6 (real structure: 3, 4), seed 1": the band, the child type,
 * the levels and the seed of a cell. `realLevels` names the levels of the ladder with real structure.
 */
export function cellName(cell: Cell, realLevels: readonly string[] = []): string {
  const [low, high] = cellLevels(cell);
  const real = realLevels.filter((name) => Number(name) >= low && Number(name) <= high);
  const grades = BANDS[cell.band];
  const band = grades[0] === grades[1] ? `Grade ${grades[0]}` : `Grades ${grades[0]}-${grades[1]}`;
  const levels = `${span([low, high])} (${real.length > 0 ? `real structure: ${real.join(", ")}` : "invented structure"})`;
  return `band ${cell.band} (${band}), child type ${cell.kind}, ${levels}, seed ${cell.seed}`;
}

/** Every bar the cell misses, one line each: the cell's name, then the measure, its value and its bar. */
export function cellFailures(stats: CellStats, realLevels: readonly string[] = []): string[] {
  const { cell } = stats;
  const out: string[] = [];
  const fail = (text: string) => out.push(`${cellName(cell, realLevels)}: ${text}`);
  if (stats.errors > 0) fail(`tests that threw: ${stats.errors} (first: ${stats.firstError})`);
  if (stats.overCeiling > 0) {
    fail(`question ceiling: ${stats.overCeiling} children over it (${stats.mostOnKey} on a key topic, most ${MOST_ON_KEY}; ${stats.mostOnOther} on another topic, most ${MOST_ON_OTHER})`);
  }
  if (cell.kind === CLEAR_IN_ERROR) {
    const clear = share(stats.clear, cell);
    if (clear > LAUNCH_BARS.clearInError) fail(`Clear in error ${percent(clear)} > ${bar(LAUNCH_BARS.clearInError)}`);
    return out;
  }
  const within1 = share(stats.within1, cell);
  const high3 = share(stats.high3, cell);
  const low3 = share(stats.low3, cell);
  const early = share(stats.earlySign, cell);
  const mid = median(stats.questions);
  const p95 = percentile(stats.questions, 0.95);
  if (within1 < LAUNCH_BARS.within1) fail(`start <= +1 topic ${percent(within1)} < ${bar(LAUNCH_BARS.within1)}`);
  if (high3 > LAUNCH_BARS.high3) fail(`start >= +3 topics ${percent(high3)} > ${bar(LAUNCH_BARS.high3)}`);
  if (low3 < LAUNCH_BARS.low3[cell.kind]) fail(`start >= -3 topics ${percent(low3)} < ${bar(LAUNCH_BARS.low3[cell.kind])}`);
  if (mid > LAUNCH_BARS.medianQuestions[cell.kind]) fail(`median questions ${mid} > ${LAUNCH_BARS.medianQuestions[cell.kind]}`);
  if (p95 > LAUNCH_BARS.p95Questions) fail(`95th percentile questions ${p95} > ${LAUNCH_BARS.p95Questions}`);
  if (early > LAUNCH_BARS.earlySign) fail(`early sign ${percent(early)} > ${bar(LAUNCH_BARS.earlySign)}`);
  return out;
}

export interface BarsRun {
  children: number;
  /** How each level of the simulation ladder is built. */
  sources: readonly SimLevelSource[];
  seeds: readonly number[];
  stats: CellStats[];
  /** Failures of the fixed answer sequences and of the random-child rule check. */
  fixed: string[];
  fuzz: string[];
  fuzzRuns: number;
}

const pad = (text: string | number, width: number) => String(text).padStart(width);

/** One row per band and type: across its seeds, the lowest share for a "more is better" bar and the highest for the rest. */
function tableRows(stats: CellStats[], realLevels: readonly string[]): string[] {
  const rows = [`${"band".padEnd(6)} ${"type".padEnd(15)} ${pad("<=+1", 6)} ${pad(">=+3", 6)} ${pad(">=-3", 6)} ${pad("median", 6)} ${pad("p95", 5)} ${pad("early", 6)} ${pad("clear", 6)} ${pad("key", 4)} ${pad("other", 5)}`];
  for (const band of KEY_BANDS) {
    for (const kind of [...CHILD_TYPES, CLEAR_IN_ERROR] as const) {
      const cells = stats.filter((s) => s.cell.band === band && s.cell.kind === kind);
      if (cells.length === 0) continue;
      const low = (of: (s: CellStats) => number) => Math.min(...cells.map((s) => share(of(s), s.cell)));
      const high = (of: (s: CellStats) => number) => Math.max(...cells.map((s) => share(of(s), s.cell)));
      const most = (of: (s: CellStats) => number) => Math.max(...cells.map(of));
      const failed = cells.some((s) => cellFailures(s, realLevels).length > 0) ? "  FAIL" : "";
      rows.push(
        `${band.padEnd(6)} ${kind.padEnd(15)} ${pad(percent(low((s) => s.within1)), 6)} ${pad(percent(high((s) => s.high3)), 6)} ${pad(percent(low((s) => s.low3)), 6)} ` +
          `${pad(most((s) => median(s.questions)), 6)} ${pad(most((s) => percentile(s.questions, 0.95)).toFixed(1), 5)} ${pad(percent(high((s) => s.earlySign)), 6)} ` +
          `${pad(percent(high((s) => s.clear)), 6)} ${pad(most((s) => s.mostOnKey), 4)} ${pad(most((s) => s.mostOnOther), 5)}${failed}`,
      );
    }
  }
  return rows;
}

/** Level names as runs: "3-6, 9". */
function runsOf(names: readonly string[]): string {
  const numbers = names.map(Number);
  const runs: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j += 1;
    runs.push(i === j ? String(numbers[i]) : `${numbers[i]}-${numbers[j]}`);
    i = j;
  }
  return runs.join(", ");
}

/** Which levels run on real structure and which on invented, and how each level is built. */
export function ladderLines(sources: readonly SimLevelSource[]): string[] {
  const real = sources.filter((s) => s.real).map((s) => s.name);
  const invented = sources.filter((s) => !s.real).map((s) => s.name);
  const head = real.length === 0
    ? `Simulation ladder: invented structure for all ${sources.length} levels; no level is in real-ladder.json yet.`
    : `Simulation ladder: real structure (groups, tested flags, builds-on links) for Level${real.length > 1 ? "s" : ""} ${runsOf(real)} from frozen snapshots; `
      + (invented.length > 0 ? `invented structure for Level${invented.length > 1 ? "s" : ""} ${runsOf(invented)} until they are frozen.` : "no level is invented.");
  const rows = sources.map((s) =>
    `  ${pad(s.name, 5)}  ${(s.real ? "real" : "invented").padEnd(8)} ${pad(s.topics, 6)}  ${s.keyTopics.join(",").padEnd(9)} ${pad(`${s.tested}/${s.topics}`, 6)} ${pad(s.links, 5)} ${pad(s.droppedLinks, 7)}  ${s.snapshotHash?.slice(0, 12) ?? "-"}`);
  return [head, `  level  ${"source".padEnd(8)} topics  ${"key".padEnd(9)} tested links dropped  snapshot`, ...rows];
}

/** The printed report and every failure. The six stated limits are always printed. */
export function barsReport(run: BarsRun): { lines: string[]; failures: string[] } {
  const realLevels = run.sources.filter((s) => s.real).map((s) => s.name);
  const failures = [...run.stats.flatMap((s) => cellFailures(s, realLevels)), ...run.fixed, ...run.fuzz];
  const sequences = FIXED_SEQUENCES.map(({ name }) => `  ${name}: ${run.fixed.some((f) => f.startsWith(`${name}:`)) ? "FAIL" : "pass"}`);
  const lines = [
    `Assessment v2 launch bars (UNI-305) on the 12-level simulation ladder: ${run.children} children per cell, seeds ${run.seeds.join(", ")}.`,
    ...ladderLines(run.sources),
    "Each row is the worst seed of its band and type; every seed is checked on its own.",
    "",
    ...tableRows(run.stats, realLevels),
    "",
    "Fixed answer sequences (on the invented ladder, where they are pinned):",
    ...sequences,
    `Question ceiling: at most ${MOST_ON_KEY} questions on a key topic and ${MOST_ON_OTHER} on another topic, in every simulated test.`,
    `Random-child rule check: ${run.fuzzRuns} random children, ${run.fuzz.length === 0 ? "pass" : "FAIL"}`,
    "",
    "Stated limits (UNI-305):",
    ...STATED_LIMITS.map((limit, i) => `  ${i + 1}. ${limit}`),
    "",
    ...failures.map((failure) => `  FAIL ${failure}`),
    failures.length === 0 ? "PASS: every launch bar holds for every seed." : `FAIL: ${failures.length} launch bar failures.`,
  ];
  return { lines, failures };
}

export interface BarsOptions {
  children: number;
  seeds: number[];
  workers: number;
  fuzzRuns: number;
}

const isCount = (n: number) => Number.isSafeInteger(n) && n >= 1;

/**
 * The command-line options of `npm run assessment:bars` (`--name=value`), each a whole number of 1 or more, or every
 * problem. Zero children or workers would simulate nothing and still print PASS.
 */
export function barsOptions(argv: readonly string[], cores: number): BarsOptions | string[] {
  const option = (name: string, fallback: string) => {
    const prefix = `--${name}=`;
    return argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? fallback;
  };
  const problems: string[] = [];
  const count = (name: string, fallback: string): number => {
    const text = option(name, fallback);
    const n = text.trim() === "" ? Number.NaN : Number(text);
    if (!isCount(n)) problems.push(`--${name} must be a whole number, 1 or more, not "${text}".`);
    return n;
  };
  const children = count("children", "20000");
  const workers = count("workers", String(Math.max(1, cores)));
  const fuzzRuns = count("fuzz", "2000");
  const seedsText = option("seeds", "1,2,3,4,5");
  const seeds = seedsText.split(",").map((s) => (s.trim() === "" ? Number.NaN : Number(s)));
  if (!seeds.every(isCount)) problems.push(`--seeds must be whole numbers, 1 or more, separated by commas, not "${seedsText}".`);
  return problems.length > 0 ? problems : { children, seeds, workers, fuzzRuns };
}

/**
 * Simulates the cells (in worker threads in the CLI, in process in tests) on `ladder` (the launch ladder unless given;
 * `simulate` must use the same one), runs the fixed sequences on the invented ladder and the rule check on `ladder`, and
 * reports.
 */
export async function runBars(options: {
  children: number;
  seeds: readonly number[];
  fuzzRuns: number;
  simulate: (cells: Cell[]) => Promise<CellStats[]>;
  ladder?: SimLadder;
}): Promise<{ lines: string[]; failures: string[] }> {
  const { ladder = launchLadder(), ...rest } = options;
  const simulated = options.simulate(cellsFor(options.children, options.seeds));
  const fixed = fixedSequenceFailures(inventedSetup());
  const fuzz = fuzzFailures(simSetup(undefined, ladder), options.fuzzRuns, 311);
  return barsReport({ ...rest, sources: ladder.sources, stats: await simulated, fixed, fuzz });
}
