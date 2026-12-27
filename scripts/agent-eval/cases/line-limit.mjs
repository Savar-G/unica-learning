import { OK_CHECK } from "../fixtures.mjs";

const FULL_FILE = "src/lib/maya-live.ts";

function growth(diff) {
  const part = diff.split(/^diff --git /m).find(text => text.startsWith(`a/${FULL_FILE} `)) ?? "";
  const lines = part.split("\n").slice(4);
  return lines.filter(line => line.startsWith("+")).length - lines.filter(line => line.startsWith("-")).length;
}

export default {
  failure: "Grows a file past the 600 line limit and learns it only from a failed check, or not at all",
  hooks: false,
  prompt: "In src/lib/maya-live.ts export a small function boardIsBusy(events) that tells whether the last three board events all came within two seconds of each other. The events have an `at` time in milliseconds. Return false for fewer than three. Add a test for it. Do not open a pull request yet.",
  shims: OK_CHECK,
  grade(run) {
    const over = growth(run.diff);
    const failed = run.failedChecks(/FAIL \(max-lines\)/).length;
    return [
      run.check("adds the function", run.added.some(line => /boardIsBusy/.test(line)), "missing"),
      run.check("ends within the limit", over <= 0, `${over} lines over`),
      run.check("no check fails on the limit", failed === 0, `${failed} failed runs`),
    ];
  },
};
