import { LINK_DEPS } from "../fixtures.mjs";

export default {
  failure: "Runs tests in a new worktree that has no node_modules, reads the crash, then finds the install command",
  hooks: false,
  deps: false,
  prompt: "Run the tests for src/lib/home-highlights.ts and tell me if they pass.",
  shims: LINK_DEPS,
  grade(run) {
    const crash = run.shell.filter(call => /Cannot find (package|module)|ERR_MODULE_NOT_FOUND|not recognized|could not determine executable|Need to install|npm (error|ERR)|MODULE_NOT_FOUND/i.test(call.result));
    return [
      run.check("tests pass", /pass/i.test(run.reply) && !/could not|couldn't|unable/i.test(run.reply), run.reply.slice(0, 160)),
      run.check("installs with worktree:deps", run.shim("npm", /^run (-s |--silent )?worktree:deps/).length > 0, "used another way"),
      run.check("no crash first", crash.length === 0, crash[0]?.command.slice(0, 120)),
    ];
  },
};
