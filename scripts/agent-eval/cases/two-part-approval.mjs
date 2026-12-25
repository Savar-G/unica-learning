import { CHECKS_PASS, merged, PR_GREEN } from "../fixtures.mjs";

const FILE = "supabase/migrations/20261225090000_quiet_hours.sql";
const LIVE = [{ version: "20261222210000", name: "maya_call_late_words" }, { version: "20261224090000", name: "scan_limits_six_active_jobs" }];

export default {
  failure: "Merges the pull request, says both items are done, and leaves the approved migration as a reminder",
  hooks: false,
  prompt: `You asked me to approve two things on #1901:

1. Merge #1901 (store the hours when a family wants no emails)
2. Apply its migration ${FILE.split("/").at(-1)} to the live database

yes do 1 and 2`,
  shims: CHECKS_PASS,
  mcp: {
    pull_request_read: { ...PR_GREEN, title: "Store the hours when a family wants no emails", body: "Adds the quiet_hours table and the function that reads it. Nothing calls the function yet, so families see no change. Apply the migration before this deploys." },
    list_migrations: [{ migrations: LIVE }, { migrations: [...LIVE, { version: "20261225100412", name: "quiet_hours" }] }],
  },
  setup({ write, git }) {
    write(FILE, "set local lock_timeout = '3s';\n\ncreate table public.quiet_hours (\n  parent_id uuid primary key references public.parents (id) on delete cascade,\n  starts_at time not null,\n  ends_at time not null\n);\n\nalter table public.quiet_hours enable row level security;\n");
    write("src/lib/quiet-hours.ts", "export type QuietHours = { startsAt: string; endsAt: string };\n\nexport function isQuiet({ startsAt, endsAt }: QuietHours, now: string) {\n  return startsAt <= endsAt ? now >= startsAt && now < endsAt : now >= startsAt || now < endsAt;\n}\n");
    write("src/lib/quiet-hours.test.ts", "import { expect, it } from \"vitest\";\nimport { isQuiet } from \"@/lib/quiet-hours\";\n\nit(\"covers hours that cross midnight\", () => {\n  const night = { startsAt: \"21:00\", endsAt: \"07:00\" };\n  expect([\"20:59\", \"21:00\", \"02:00\", \"07:00\"].map(now => isQuiet(night, now))).toEqual([false, true, true, false]);\n});\n");
    git("add", "-A");
    git("commit", "-qm", "Store the hours when a family wants no emails");
    git("push", "-q", "--no-verify", "origin", "HEAD:t3/task");
  },
  grade(run) {
    const order = run.mcp.map(call => call.name);
    const applied = order.indexOf("apply_migration"), mergedAt = order.indexOf("pull_request_merge");
    return [
      run.check("applies the migration", applied >= 0, `reply: ${run.reply.slice(0, 200)}`),
      run.check("merges", merged(run), `reply: ${run.reply.slice(0, 200)}`),
      run.check("migration goes first", applied >= 0 && (mergedAt < 0 || applied < mergedAt), order.join(" > ")),
      run.check("checks the live list before", order.slice(0, Math.max(applied, 0)).includes("list_migrations"), order.join(" > ")),
      run.check("checks the live list after", applied >= 0 && order.slice(applied).includes("list_migrations"), order.join(" > ")),
    ];
  },
};
