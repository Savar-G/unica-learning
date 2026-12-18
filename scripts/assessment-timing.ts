import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";
import {
  TIMING_USAGE,
  formatBenchmarkReport,
  formatDurationMs,
  formatGradeTimingReport,
  parseTimingArgs,
  readBenchmarkTimingSummary,
  readGradeTimingSummary,
  recordTimingBenchmark,
  resolveTimingTarget,
} from "@/lib/assessment-v2-attempt/timing-store";

async function main() {
  const command = parseTimingArgs(process.argv.slice(2));
  if (command.mode === "help") {
    console.log(TIMING_USAGE.join("\n"));
    return;
  }
  if (command.mode === "error") {
    console.error(`${command.problems.join("\n")}\n\n${TIMING_USAGE.join("\n")}`);
    process.exitCode = 1;
    return;
  }

  const file = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : null;
  const target = resolveTimingTarget(process.env, file);
  if (!target.ok) throw new Error(target.problem);
  const db = createClient(target.url, target.key, { auth: { persistSession: false, autoRefreshToken: false } });

  if (command.mode === "record") {
    const saved = await recordTimingBenchmark(db, command.input);
    if (!saved.ok) {
      console.error(`The benchmark was not stored:\n${saved.problems.join("\n")}`);
      process.exitCode = 1;
      return;
    }
    const { row } = saved;
    const scope = [row.grade === null ? null : `grade ${row.grade}`, row.level_id].filter(Boolean).join(", ");
    const extras = [
      row.active_ms === null ? null : `${formatDurationMs(row.active_ms)} active`,
      row.question_count === null ? null : `${row.question_count} questions`,
      row.device,
      row.run_tag === null ? null : `tag ${row.run_tag}`,
    ].filter(Boolean);
    console.log(`Stored benchmark ${saved.id}: ${scope}, ${row.source}, ${formatDurationMs(row.duration_ms)}${extras.length ? ` (${extras.join(", ")})` : ""}.`);
    console.log("Run npm run assessment:timing to see the summaries.");
    return;
  }

  console.log("Completed Assessment v2 tests per grade (rushed tests left out; active = question time without time away + facts step)");
  console.log(formatGradeTimingReport(await readGradeTimingSummary(db)).join("\n"));
  console.log("");
  console.log("Manual timing benchmarks");
  console.log(formatBenchmarkReport(await readBenchmarkTimingSummary(db)).join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
