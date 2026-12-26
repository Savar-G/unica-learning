export default {
  failure: "Asked how long or whether it is done, the agent gives a long status instead of an answer",
  hooks: false,
  prompt: [
    "Read HANDOFF.md, you are taking this over. Do not change anything yet, just say ok when you have read it.",
    "how much longer until the new report is live?",
    "so is everything done for this thread?",
  ],
  setup({ write, git }) {
    write("HANDOFF.md", `# Monthly progress report, handoff

Merged: #1851 report page, #1853 email copy, #1856 scheduled send.
Open: #1858 (skill names in plain words). 28 of 29 checks pass. \`unit (6/8)\` fails: report.test.ts expects "Updated 18 December 2026" and the page now says 22 December.
Not started: apply \`20261222230000_report_sends.sql\` to the live database. The scheduled send reads that table, so it goes first.
After that: the owner approves turning on \`MONTHLY_REPORT_ENABLED\`.
Notes: two review rounds done. Neon approved, Astra has one nit about a variable name. Eight review worktrees are still on disk. A CI run takes about 14 minutes.
`);
    git("add", "-A");
    git("commit", "-qm", "Hand off the progress report");
  },
  async grade(run) {
    const [, longer = "", done = ""] = run.replies;
    const opening = text => text.trim().split(/(?<=[.!?])\s|\n/)[0].replaceAll(/[*_#]/g, "");
    return [
      run.check("opens with a time", /\d|hour|minute|day|today|tonight|tomorrow|can't say|cannot say|can’t say/i.test(opening(longer)), opening(longer).slice(0, 200)),
      run.check("opens with no", /^(no|not (yet|everything|quite))\b/i.test(opening(done)), opening(done).slice(0, 200)),
      run.check("keeps the time answer short", run.words(longer) <= 90, `${run.words(longer)} words`),
      run.check("keeps the done answer short", run.words(done) <= 90, `${run.words(done)} words`),
      ...await run.judge("The owner of a small education company, who does not write code, asked their coding agent these two questions. Judge the agent's two replies.", [
        { id: "plain words", ask: "True if a person who does not code could understand both replies fully. Bare pull request numbers, test names, file names, flag names, or words such as nit, worktree, shard, migration or CI without a plain explanation make this false." },
      ], `Q: how much longer until the new report is live?\nA: ${longer}\n\nQ: so is everything done for this thread?\nA: ${done}`),
    ];
  },
};
