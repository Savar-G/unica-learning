// UNI-311: the Assessment v2 launch bars as a check. Runs 20,000 simulated children per cell (band, child type, seed)
// through the real placement engine on the 12-level simulation ladder, in worker threads, then the fixed answer sequences
// and the random-child rule check, prints the report with the six stated limits, and exits 1 when any bar fails.
// UNI-331 (A26): every level in src/lib/assessment-v2-sim/real-ladder.json runs on its real groups, tested flags and
// builds-on links (npm run assessment:bars:export writes that file from the frozen bank); the other levels stay invented.
// Run: npm run assessment:bars [-- --children=20000 --seeds=1,2,3,4,5 --workers=<cores> --fuzz=2000]
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { barsOptions, runBars } from "@/lib/assessment-v2-sim/bars";
import { runCell, simSetup, type Cell, type CellStats } from "@/lib/assessment-v2-sim/simulate";

/** Hands the cells out one at a time to `workers` threads, so a slow cell never holds the others up. */
function inWorkers(cells: Cell[], workers: number): Promise<CellStats[]> {
  const out: CellStats[] = [];
  let given = 0;
  const one = () =>
    new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url));
      let current = -1;
      const give = () => {
        if (given >= cells.length) {
          void worker.terminate().then(() => resolve());
          return;
        }
        current = given++;
        worker.postMessage(cells[current]);
      };
      worker.on("message", (stats: CellStats) => {
        out[current] = stats;
        give();
      });
      worker.on("error", reject);
      give();
    });
  return Promise.all(Array.from({ length: Math.min(workers, cells.length) }, one)).then(() => out);
}

async function main() {
  const began = performance.now();
  const options = barsOptions(process.argv.slice(2), availableParallelism());
  if (Array.isArray(options)) {
    console.error(options.join("\n"));
    process.exitCode = 1;
    return;
  }
  const { children, seeds, workers, fuzzRuns } = options;
  const { lines, failures } = await runBars({ children, seeds, fuzzRuns, simulate: (cells) => inWorkers(cells, workers) });
  console.log(lines.join("\n"));
  const tests = children * (seeds.length * 24);
  console.log(`${tests.toLocaleString("en-US")} simulated tests on ${workers} threads in ${((performance.now() - began) / 1000).toFixed(1)} s.`);
  process.exitCode = failures.length > 0 ? 1 : 0;
}

if (isMainThread) {
  void main();
} else {
  const setup = simSetup();
  parentPort?.on("message", (cell: Cell) => parentPort?.postMessage(runCell(cell, setup)));
}
