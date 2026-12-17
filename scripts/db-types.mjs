// External (Supabase CLI): supabase gen types writes errors to stdout instead of stderr on failure, so validate stdout before overwriting database.types.ts.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { KEYCHAIN_ITEM, PROJECT, supabaseToken } from "./supabase-token.mjs";

const OUT = new URL("../src/lib/database.types.ts", import.meta.url);

const token = supabaseToken();
let types;
try {
  types = execFileSync("supabase", ["gen", "types", "typescript", "--project-id", PROJECT, "--schema", "public"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: token ? { ...process.env, SUPABASE_ACCESS_TOKEN: token } : process.env,
  });
} catch (e) {
  console.error(`db:types: the Supabase CLI failed. ${e.stdout?.trim() || e.message}`);
  if (!token) console.error(`db:types: no access token found. Store one in the Keychain item "${KEYCHAIN_ITEM}" (see scripts/db-types.mjs).`);
  process.exit(1);
}
if (!types.startsWith("export type Json")) {
  console.error(`db:types: the CLI answer is not the types; src/lib/database.types.ts is unchanged.\n${types.slice(0, 500)}`);
  process.exit(1);
}
writeFileSync(OUT, `${types.trimEnd()}\n`);
console.log("db:types: wrote src/lib/database.types.ts");
