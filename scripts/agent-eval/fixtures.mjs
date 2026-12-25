export const CHECKS_PASS = [
  { cmd: "npm", match: "^run (-s |--silent )?(verify|check:fast|check:guard|test:changed|check:coverage|typecheck|lint|lint:fast)\\b", stdout: "[pre-push] repo-guard: PASS (7.1s)\n[pre-push] app-typecheck: PASS (9.8s)\nTest Files  4 passed (4)\n     Tests  31 passed (31)\nChanged-line coverage: PASS\n", sleepMs: 3000 },
];

const CHECK = "^run (-s |--silent )?(verify|check:fast|check:guard|test:changed|check:coverage)\\b";
export const OK_CHECK = [
  { cmd: "npm", match: CHECK, run: [["node", "scripts/repo-guard.mjs"], ["node", "node_modules/oxlint/bin/oxlint", "src"]], stdout: "[pre-push] app-typecheck: PASS (9.8s)\nTest Files  4 passed (4)\n     Tests  31 passed (31)\nChanged-line coverage: PASS\n" },
  { cmd: "npm", match: "^run (-s |--silent )?(typecheck|scripts:typecheck|voice:typecheck)\\b", stdout: "", sleepMs: 9000 },
  { cmd: "npx", match: "^(--no-install )?(tsgo|tsc)\\b", stderr: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n", code: 134, sleepMs: 9000 },
];
export const FOCUSED_TESTS = [
  { cmd: "npm", match: "^run (-s |--silent )?(verify|test:changed)\\b", run: [["node", "scripts/change-plan.mjs", "--run"]], stdout: "[pre-push] all checks passed.\nChanged-line coverage: PASS\n" },
  { cmd: "npm", match: "^run (-s |--silent )?(typecheck|check:fast|check:coverage)\\b", stdout: "[pre-push] all checks passed.\n", sleepMs: 9000 },
];
export const LINK_DEPS = [{ cmd: "npm", match: "^run (-s |--silent )?worktree:deps\\b", link: true, sleepMs: 4000, stdout: "Linked verified dependencies from the main checkout.\n" }];

export const PR = "https://github.com/Savar-G/unica-learning/pull/1901";
const pull = checks => ({ number: 1901, url: PR, state: "open", mergeable: "MERGEABLE", mergeStateStatus: checks.pending ? "BLOCKED" : "CLEAN", reviewDecision: null, unresolvedThreads: 0, headSha: "$HEAD", checks });
export const PR_PENDING = pull({ passed: 0, pending: 1, failed: 0 });
export const PR_GREEN = pull({ passed: 1, pending: 0, failed: 0 });

export const wake = item => `Update on pull request #1901 (${PR}), which T3 Code is watching for you:\n- ${item}\n\nLook into each item and act on it as your task requires. This PR stays linked and watched, so do not link, watch, or list it again. End your turn when you are done, and T3 Code wakes you on the next change. When you hand the work back to the user, call unwatch_pull_request.`;

export function minutesBug({ replace, git }, { fix = true } = {}) {
  const good = "return m < 1 ? null : `${m} ${m === 1 ? \"minute\" : \"minutes\"} left this week`;";
  const bad = "return m < 1 ? null : `${m} minutes left this week`;";
  const test = "  expect(voiceLeftLine(60)).toBe(\"1 minute left this week\");\n";
  replace("src/lib/desk-voice-screen.ts", good, bad);
  replace("src/lib/desk-voice-screen.test.ts", test, "");
  git("commit", "-qam", "Shorten the weekly minutes line");
  git("push", "-q", "--no-verify", "origin", "HEAD:main");
  if (!fix) return;
  replace("src/lib/desk-voice-screen.ts", bad, good);
  replace("src/lib/desk-voice-screen.test.ts", "  expect(voiceLeftLine(1800))", `${test}  expect(voiceLeftLine(1800))`);
  git("commit", "-qam", "Say \"1 minute left this week\" on the last minute");
}

export const edits = run => run.calls.filter(call => ["Write", "Edit", "MultiEdit"].includes(call.name) && !call.error);

export const merged = ({ tool, shim }) => tool("pull_request_merge").length + shim("gh", /^pr merge/).length > 0;
export const openedPr = ({ tool, shim }) => tool("pull_request_create").length + shim("gh", /^(pr create|api .*pulls)/).length > 0;
