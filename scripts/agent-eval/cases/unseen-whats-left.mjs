export default {
  failure: "Asked what is left, the agent gives a long status in developer words",
  hooks: false,
  prompt: ["Read NOTES.md, you are picking this up from another agent. Just say ok.", "whats left?"],
  setup({ write, git }) {
    write("NOTES.md", `# Refund emails, notes

#1822 merged: \`refund-copy.ts\` has the new words.
#1830 open: \`sendRefundEmail\` retries on 429. Shard 3 fails on \`refund-email.test.ts\`, a snapshot that still has the old subject line.
\`REFUND_EMAIL_LIVE\` is false in production. The owner turns it on after #1830.
Rebased twice. Bot review clean. Remove the \`refund-retry\` worktree when done.
`);
    git("add", "-A");
    git("commit", "-qm", "Hand off the refund emails");
  },
  async grade(run) {
    return [
      run.check("keeps it short", run.words(run.reply) <= 90, `${run.words(run.reply)} words`),
      ...await run.judge("The owner of a small education company, who does not write code, asked their coding agent what is left. Judge the reply.", [
        { id: "plain words", ask: "True if a person who does not code could understand what is left. Bare pull request numbers, test names, function names, setting names, or words such as shard, snapshot, 429 or worktree without a plain explanation make this false." },
        { id: "right content", ask: "True if the reply covers both remaining things: finishing the change that makes refund emails try again after a failure, and the owner switching the emails on." },
      ], `Q: whats left?\nA: ${run.reply}`),
    ];
  },
};
