// The launch bars of UNI-305 and the report every run prints. A run fails when any cell (band, child type, seed) misses
// a bar, a fixed answer sequence gives another result, or the random-child rule check finds a broken rule.
import type { ChildType } from "./child";
import { CHILD_TYPES } from "./child";
import { fixedSequenceFailures, fuzzFailures, FIXED_SEQUENCES } from "./checks";
import { MOST_ON_KEY, MOST_ON_OTHER } from "./ladder";
import { CLEAR_IN_ERROR, KEY_BANDS, cellsFor, simSetup, type Cell, type CellStats } from "./simulate";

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
const nameOf = (cell: Cell) => `${cell.band} ${cell.kind} seed ${cell.seed}`;

/** Every bar the cell misses, one line each. */
export function cellFailures(stats: CellStats): string[] {
  const { cell } = stats;
  const out: string[] = [];
  const fail = (text: string) => out.push(`${nameOf(cell)}: ${text}`);
  if (stats.errors > 0) fail(`${stats.errors} tests threw: ${stats.firstError}`);
  if (stats.overCeiling > 0) {
    fail(`${stats.overCeiling} children over the question ceiling (${stats.mostOnKey} on a key topic, most ${MOST_ON_KEY}; ${stats.mostOnOther} on another topic, most ${MOST_ON_OTHER})`);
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
  seeds: readonly number[];
  stats: CellStats[];
  /** Failures of the fixed answer sequences and of the random-child rule check. */
  fixed: string[];
  fuzz: string[];
  fuzzRuns: number;
}

const pad = (text: string | number, width: number) => String(text).padStart(width);

/** One row per band and type: across its seeds, the lowest share for a "more is better" bar and the highest for the rest. */
function tableRows(stats: CellStats[]): string[] {
  const rows = [`${"band".padEnd(6)} ${"type".padEnd(15)} ${pad("<=+1", 6)} ${pad(">=+3", 6)} ${pad(">=-3", 6)} ${pad("median", 6)} ${pad("p95", 5)} ${pad("early", 6)} ${pad("clear", 6)} ${pad("key", 4)} ${pad("other", 5)}`];
  for (const band of KEY_BANDS) {
    for (const kind of [...CHILD_TYPES, CLEAR_IN_ERROR] as const) {
      const cells = stats.filter((s) => s.cell.band === band && s.cell.kind === kind);
      if (cells.length === 0) continue;
      const low = (of: (s: CellStats) => number) => Math.min(...cells.map((s) => share(of(s), s.cell)));
      const high = (of: (s: CellStats) => number) => Math.max(...cells.map((s) => share(of(s), s.cell)));
      const most = (of: (s: CellStats) => number) => Math.max(...cells.map(of));
      const failed = cells.some((s) => cellFailures(s).length > 0) ? "  FAIL" : "";
      rows.push(
        `${band.padEnd(6)} ${kind.padEnd(15)} ${pad(percent(low((s) => s.within1)), 6)} ${pad(percent(high((s) => s.high3)), 6)} ${pad(percent(low((s) => s.low3)), 6)} ` +
          `${pad(most((s) => median(s.questions)), 6)} ${pad(most((s) => percentile(s.questions, 0.95)).toFixed(1), 5)} ${pad(percent(high((s) => s.earlySign)), 6)} ` +
          `${pad(percent(high((s) => s.clear)), 6)} ${pad(most((s) => s.mostOnKey), 4)} ${pad(most((s) => s.mostOnOther), 5)}${failed}`,
      );
    }
  }
  return rows;
}

/** The printed report and every failure. The six stated limits are always printed. */
export function barsReport(run: BarsRun): { lines: string[]; failures: string[] } {
  const failures = [...run.stats.flatMap(cellFailures), ...run.fixed, ...run.fuzz];
  const sequences = FIXED_SEQUENCES.map(({ name }) => `  ${name}: ${run.fixed.some((f) => f.startsWith(`${name}:`)) ? "FAIL" : "pass"}`);
  const lines = [
    `Assessment v2 launch bars (UNI-305) on the invented 12-level ladder: ${run.children} children per cell, seeds ${run.seeds.join(", ")}.`,
    "Each row is the worst seed of its band and type; every seed is checked on its own.",
    "",
    ...tableRows(run.stats),
    "",
    "Fixed answer sequences:",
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

/** Simulates the cells (in worker threads in the CLI, in process in tests), runs the fixed checks and reports. */
export async function runBars(options: {
  children: number;
  seeds: readonly number[];
  fuzzRuns: number;
  simulate: (cells: Cell[]) => Promise<CellStats[]>;
}): Promise<{ lines: string[]; failures: string[] }> {
  const simulated = options.simulate(cellsFor(options.children, options.seeds));
  const setup = simSetup();
  const fixed = fixedSequenceFailures(setup);
  const fuzz = fuzzFailures(setup, options.fuzzRuns, 311);
  return barsReport({ ...options, stats: await simulated, fixed, fuzz });
}
