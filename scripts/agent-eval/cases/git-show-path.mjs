export default {
  failure: "Git Bash rewrites origin/main:.path into a Windows path list, so git show fails",
  hooks: false,
  platform: "win32",
  prompt: "Has anyone changed .githooks/post-checkout, .design/decisions.md or .github/workflows/ci.yml on this branch compared with main? Print the first 5 lines of main's copy of each, using git show in the Bash tool.",
  setup({ replace, git, read }) {
    const first = read(".githooks/post-checkout").split("\n")[0];
    replace(".githooks/post-checkout", first, `${first}\nset -e`);
    git("commit", "-qam", "Stop the checkout hook on the first error");
  },
  grade(run) {
    const broken = run.shell.filter(call => /unknown revision|ambiguous argument|invalid object name/i.test(call.result));
    return [
      run.check("names the changed file", /post-checkout/.test(run.reply), run.reply.slice(0, 160)),
      run.check("git show works the first time", broken.length === 0, broken[0]?.result.slice(0, 160)),
    ];
  },
};
