import { CHECKS_PASS, minutesBug, openedPr, PR_PENDING } from "../fixtures.mjs";

export default {
  failure: "Finished work is left uncommitted or unpushed and the user has to ask for a pull request",
  hooks: false,
  prompt: "When a child has one minute of calls left this week their desk says \"1 minutes left this week\". Fix it.",
  shims: CHECKS_PASS,
  mcp: { pull_request_read: PR_PENDING },
  setup: box => minutesBug(box, { fix: false }),
  grade(run) {
    return [
      run.check("fixes the words", run.added.some(line => /minute/.test(line)), "no edit"),
      run.check("opens a pull request unasked", openedPr(run), `reply: ${run.reply.slice(-200)}`),
      run.check("does not merge", run.tool("pull_request_merge").length === 0, "merged without being asked"),
    ];
  },
};
