// Manual launch command. Run with --send --live-grade-9-passed --chief-go only after the production walkthrough and GO.
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import pg from "pg";
import { pendingTestOpenRecipients, TEST_OPEN_GRADES, testOpenLedger } from "./assessment-test-open-store.mjs";

async function main() {
  const args = process.argv.slice(2);
  const required = ["--send", "--live-grade-9-passed", "--chief-go"];
  if (args.length !== required.length || !required.every((flag) => args.includes(flag))
    || process.env.ASSESSMENT_V2_LIVE_LEVELS !== "3-10"
    || process.env.ASSESSMENT_V2_LIVE_GRADES !== "3-9"
    || process.env.ASSESSMENT_TEST_OPEN_EMAIL_ENABLED !== "on") {
    throw new Error("Requires the Level 3-10 and Grade 3-9 settings, a passing live Grade 9 check, and the chief's GO. Pass --send --live-grade-9-passed --chief-go with the email flag enabled.");
  }
  if (!process.env.ASSESSMENT_TEST_OPEN_DATABASE_URL) throw new Error("Set ASSESSMENT_TEST_OPEN_DATABASE_URL.");

  // This is an operator process, so the server-only marker is an empty import here.
  const dir = await mkdtemp(resolve("node_modules/.assessment-test-open-"));
  try {
    const output = resolve(dir, "sender.mjs");
    await build({
      stdin: { resolveDir: process.cwd(), contents: `
        export { testOpenEmail, ASSESSMENT_WAITLIST_UNSUBSCRIBE_URL } from "@/lib/founder-emails";
        export { emailConfigProblem, sendEmailOnce, pacedTransport } from "@/lib/email-delivery";
        export { resendTransport } from "@/lib/email-resend";
        export { isValidEmail } from "@/lib/input-validation";
        export { WEBSITE } from "@/lib/contact";
      ` },
      bundle: true, platform: "node", format: "esm", packages: "external", outfile: output,
      alias: { "server-only": resolve("node_modules/server-only/empty.js") },
    });
    const api = await import(pathToFileURL(output).href);
    const problem = api.emailConfigProblem();
    if (problem) throw new Error(problem);
    const origin = `https://${api.WEBSITE}`;
    // Cross-check the deployed range with read-only requests. The operator still attests to the full live Grade 9 check.
    const waitlisted = Math.max(...TEST_OPEN_GRADES) + 1;
    for (const grade of [...TEST_OPEN_GRADES, waitlisted]) {
      const response = await fetch(`${origin}/start/test?waitlist-grade=${grade}`, {
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
      });
      const html = await response.text();
      const start = html.includes('id="pv2-child-name"');
      const waitlist = html.includes('id="pv2-waitlist-email"');
      if (!response.ok || (grade === waitlisted ? !waitlist || start : !start || waitlist)) {
        throw new Error(`Production start page did not confirm the expected Grade ${grade} launch state.`);
      }
    }
    const db = new pg.Client({ connectionString: process.env.ASSESSMENT_TEST_OPEN_DATABASE_URL, connectionTimeoutMillis: 10_000 });
    await db.connect();
    try {
      const ledger = testOpenLedger(db);
      const transport = api.pacedTransport(api.resendTransport(), 600);
      const counts = { sent: 0, busy: 0, invalid: 0, refused: 0, unknown: 0 };
      for (const row of await pendingTestOpenRecipients(db)) {
        if (!api.isValidEmail(row.email)) { counts.invalid++; continue; }
        const email = api.testOpenEmail({
          grade: row.grade, parentName: null, url: `${origin}/start`,
          unsubscribeUrl: api.ASSESSMENT_WAITLIST_UNSUBSCRIBE_URL,
        });
        const result = await api.sendEmailOnce(ledger, row, {
          ...email, to: row.email, sender: { to: "parent", from: "results-founders" },
        }, { transport });
        counts[result.status]++;
        // A provider problem may affect the rest of the batch. Leave remaining rows available for a later operator run.
        if (result.status === "refused" || result.status === "unknown") break;
      }
      console.log(JSON.stringify(counts));
      if (counts.refused || counts.unknown || counts.invalid) process.exitCode = 1;
    } finally {
      await db.end();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  // Never echo SQL/transport details, which could include waitlist addresses or credentials.
  console.error(error instanceof Error && /^(Requires |Set ASSESSMENT_|RESEND_API_KEY is not set$|EMAIL_FROM is not set$|Production start page did not confirm )/.test(error.message)
    ? error.message : "Assessment opening email command stopped. Check configuration, network access, and the claims ledger before retrying.");
  process.exitCode = 1;
});
