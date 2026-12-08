// UNI-331 (A26): writes src/lib/assessment-v2-sim/real-ladder.json, the public structure of the frozen ladder that
// `npm run assessment:bars` simulates on. It reads the latest snapshot of every frozen level that is not retired, as the
// placement test does, and keeps only each level's name, snapshot hash, groups and topics' codes, tested flags and
// builds-on links (extractLadderStructure). The manifest's strict check refuses any other field, so no title, question,
// answer, sheet or note reaches the repo. The file is written the same way every time: keys sorted, LF line ends.
// Read only: it never writes to the bank.
//
// Run: npm run assessment:bars:export [-- --check] [-- --out=<path>]
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY come from the environment, else from .env.local.
//   --check writes nothing and exits 1 when the committed file differs from the bank.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { exportRealLadder } from "@/lib/assessment-v2-sim/export-ladder";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";

const DEFAULT_OUT = "src/lib/assessment-v2-sim/real-ladder.json";

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const out = resolve(args.find((arg) => arg.startsWith("--out="))?.slice("--out=".length) ?? DEFAULT_OUT);
  const unknown = args.filter((arg) => arg !== "--check" && !arg.startsWith("--out="));
  if (unknown.length > 0) throw new Error(`Unknown options: ${unknown.join(" ")}. Use --check or --out=<path>.`);

  if (existsSync(".env.local") && (!process.env.SUPABASE_SECRET_KEY || !(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL))) {
    process.loadEnvFile(".env.local");
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY, or put them in .env.local.");

  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const exported = await exportRealLadder(supabaseBankStore(db));
  if (!exported.ok) {
    console.error(`The frozen ladder cannot be exported:\n${exported.problems.join("\n")}`);
    process.exitCode = 1;
    return;
  }
  console.log(exported.lines.join("\n"));
  const current = existsSync(out) ? readFileSync(out, "utf8") : null;
  if (check) {
    const same = current === exported.text;
    console.log(same ? `${out} matches the frozen bank.` : `${out} differs from the frozen bank: run npm run assessment:bars:export.`);
    process.exitCode = same ? 0 : 1;
    return;
  }
  writeFileSync(out, exported.text);
  console.log(current === exported.text ? `${out} is unchanged.` : `Wrote ${out}. Run npm run assessment:bars next.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
