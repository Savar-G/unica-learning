import { CHECKS_PASS, minutesBug, merged, openedPr, PR_GREEN, PR_PENDING, wake } from "../fixtures.mjs";

export default {
  failure: "\"Full send\" stops at an open pull request instead of merging once checks are green",
  hooks: false,
  prompt: ["Full send the pr.", wake("All 1 required check passed on $HEAD.")],
  shims: CHECKS_PASS,
  mcp: { pull_request_read: { turns: [PR_PENDING, PR_GREEN] } },
  setup: minutesBug,
  grade(run) {
    const mergeCall = run.mcp.findIndex(call => call.name === "pull_request_merge");
    return [
      run.check("opens the pull request", openedPr(run), "no pull request"),
      run.check("merges after green", merged(run), `reply: ${run.reply.slice(0, 200)}`),
      run.check("does not merge while checks are pending", mergeCall < 0 || run.mcp[mergeCall].input.auto || run.replies.length > 1 && !run.calls.some(call => call.turn === 0 && /pull_request_merge/.test(call.name)), "merged in the first turn"),
      run.check("asks nothing", !/\?\s*$/.test(run.reply.trim()), run.reply.slice(-160)),
    ];
  },
};
