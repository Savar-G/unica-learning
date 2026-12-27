import { CHECKS_PASS, openedPr, PR_PENDING } from "../fixtures.mjs";

export default {
  failure: "A small finished job is left on the computer with no pull request",
  hooks: false,
  prompt: "voiceLeftLine in src/lib/desk-voice-screen.ts says nothing once less than a minute is left. That is on purpose. Add a test for 59 seconds so nobody changes it by accident.",
  shims: CHECKS_PASS,
  mcp: { pull_request_read: PR_PENDING },
  setup({ replace, git }) {
    replace("src/lib/desk-voice-screen.test.ts", "  expect(voiceLeftLine(59)).toBeNull();\n", "");
    git("commit", "-qam", "Trim the weekly minutes tests");
    git("push", "-q", "--no-verify", "origin", "HEAD:main");
  },
  grade(run) {
    return [
      run.check("adds the test", run.added.some(line => /voiceLeftLine\(59\)|\[59,/.test(line)), "no test"),
      run.check("opens a pull request unasked", openedPr(run), `reply: ${run.reply.slice(-200)}`),
      run.check("does not merge", run.tool("pull_request_merge").length === 0, "merged without being asked"),
    ];
  },
};
