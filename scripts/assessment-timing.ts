// Assessment v2 test timing (migration 20261208040000_assessment_v2_timing.sql). With no options it prints the average,
// median and p90 test time per grade for real children and for test accounts (active and wall-clock time, rushed tests
// left out), then the manual timing benchmarks. With --record it stores one manual run (a team member timing a level's
// rows, a pilot child, a full dry run) in assessment_v2_timing_benchmarks, then prints the benchmarks.
// The views hold counts and times only; nothing printed or stored names a child or a family.
//
// Run: npm run assessment:timing [-- --help]
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY come from the environment, else from .env.local.
import { existsSync } from "node:fs";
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

  if (existsSync(".env.local") && (!process.env.SUPABASE_SECRET_KEY || !(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL))) {
    process.loadEnvFile(".env.local");
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY, or put them in .env.local.");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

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
    ].filter(Boolean);
    console.log(`Stored benchmark ${saved.id}: ${scope}, ${row.source}, ${formatDurationMs(row.duration_ms)}${extras.length ? ` (${extras.join(", ")})` : ""}.\n`);
  } else {
    console.log("Completed Assessment v2 tests per grade (rushed tests left out; active = question time without time away + facts step)");
    console.log(formatGradeTimingReport(await readGradeTimingSummary(db)).join("\n"));
    console.log("");
  }
  console.log("Manual timing benchmarks");
  console.log(formatBenchmarkReport(await readBenchmarkTimingSummary(db)).join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
