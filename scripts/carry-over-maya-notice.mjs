import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const USAGE = "Usage: node scripts/carry-over-maya-notice.mjs (--off-list <file> | --off-none) [--apply --expect <to_add>]";
const OFF_LINE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))$/i;

function readOff(text) {
  const lines = text.split("\n").map((line, n) => [line.trim(), n + 1]).filter(([line]) => line);
  if (!lines.length) throw new Error("The list is empty. Use --off-none if no family asked.");
  return lines.map(([line, n]) => {
    const [, parent, asked] = OFF_LINE.exec(line) ?? [];
    if (!parent || !(Date.parse(asked) <= Date.now())) {
      throw new Error(`Line ${n} needs a parent ID and the time the parent asked, with its time zone and not in the future, such as 2026-12-19T14:05:00-08:00.`);
    }
    return { parent, asked_at: asked };
  });
}

export function readArgs(argv, readList = (file) => readFileSync(file, "utf8")) {
  const { values } = parseArgs({ args: argv, options: {
    "off-list": { type: "string" }, "off-none": { type: "boolean" }, apply: { type: "boolean" }, expect: { type: "string" },
  } });
  if (Boolean(values["off-list"]) === Boolean(values["off-none"])) throw new Error(USAGE);
  if (Boolean(values.apply) !== (values.expect !== undefined) || (values.expect !== undefined && !/^\d+$/.test(values.expect))) throw new Error(USAGE);
  const off = values["off-list"] ? readOff(readList(values["off-list"])) : [];
  return { p_off: off, p_apply: Boolean(values.apply), ...(values.apply && { p_expect: Number(values.expect) }) };
}

const SITE = "https://unicalearning.com";

export async function liveNotice(get = fetch) {
  const response = await get(`${SITE}/api/account/maya-notice`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const live = response.ok ? await response.json().catch(() => null) : null;
  if (live?.carriedOver !== true || typeof live.version !== "string") throw new Error("The live site cannot show a carried-over family yet. Release the agreement change first.");
  return live.version;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
  const live = args.p_apply ? await liveNotice() : undefined;
  const { data, error } = await createClient(url, key, { auth: { persistSession: false } }).rpc("carry_over_maya_notice", { ...args, p_live: live });
  if (error) throw new Error(error.message);
  console.log(args.p_apply ? "Applied." : "Counts only. Nothing was written.");
  console.table(data);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : "Carry-over failed."); process.exitCode = 1; });
}
