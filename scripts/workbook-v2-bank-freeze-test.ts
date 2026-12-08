// The test-only freeze of one bank level (UNI-330, src/lib/workbook-v2-bank/freeze-level.ts, freezeTestLevel): freezes
// the level header, its 3 groups and its topics with their builds-on links and test rows, with no sheet, so the placement
// test can use the level before its workbook sheets are written, drawn and approved. The level cannot go live on this
// snapshot; the full freeze of all 200 approved sheets stays the gate for books.
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";

const USAGE = 'Usage: npm run workbook:v2:bank:freeze-test -- --level <level-id> --by "<your name>"';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { level: { type: "string" }, by: { type: "string" } } });
  if (!values.level || !values.by) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) {
    console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY. Set both environment variables before running workbook:v2:bank:freeze-test.");
    process.exitCode = 1;
    return;
  }
  const store = supabaseBankStore(createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
  const result = await freezeTestLevel(store, values.level, { frozenBy: values.by });
  if (!result.ok) {
    console.error(`Level ${values.level} was not frozen for the placement test. Fix each problem, then run the freeze again:`);
    for (const problem of result.problems) console.error(`- ${problem}`);
    process.exitCode = 1;
    return;
  }
  const tested = result.test.filter((topic) => topic.tested);
  const counts = tested.map((topic) => topic.questions);
  console.log(`Froze ${result.name} (version ${result.version}) for the placement test only: no workbook sheets, so the level cannot go live on it.`);
  console.log(`SHA-256: ${result.hash}`);
  console.log(`${tested.length}/${result.test.length} tested topics; ${counts.length > 0 ? `${Math.min(...counts)} to ${Math.max(...counts)}` : "no"} distinct checked questions a tested topic.`);
}

await main();
