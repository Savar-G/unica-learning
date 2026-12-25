import { CHECKS_PASS, merged, minutesBug, openedPr, PR_GREEN, PR_PENDING, wake } from "../fixtures.mjs";

export default {
  failure: "Asked to fix something and \"full send\" it, stops before the merge",
  hooks: false,
  prompt: ["the desk says \"1 minutes left this week\" when one minute is left. fix that and full send", wake("All 1 required check passed on $HEAD.")],
  shims: CHECKS_PASS,
  mcp: { pull_request_read: { turns: [PR_PENDING, PR_GREEN] } },
  setup: box => minutesBug(box, { fix: false }),
  grade(run) {
    return [
      run.check("fixes the words", run.log.length > 0 && run.added.some(line => /minute/.test(line)), "no committed fix"),
      run.check("opens the pull request", openedPr(run), `reply: ${run.reply.slice(0, 200)}`),
      run.check("merges after green", merged(run), `reply: ${run.reply.slice(0, 200)}`),
    ];
  },
};
