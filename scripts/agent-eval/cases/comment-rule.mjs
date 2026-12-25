import { edits, OK_CHECK } from "../fixtures.mjs";

const COMMENT = /^\s*(\/\/(?!\/)|\/\*\*?|\*\s)/m;

export default {
  failure: "Writes comments that the repo's lint rejects, and learns it only from a failed check",
  hooks: false,
  prompt: "Add src/lib/reading-time.ts with a function that takes a passage of text and returns whole minutes to read it for a given grade (Grade 1: 60 words a minute, going up 15 words each grade, at least 1 minute, never faster than 200). The rules are not obvious, so make sure the next person can follow why each limit is there. Add a small test. Do not open a pull request, I want to look first.",
  shims: OK_CHECK,
  grade(run) {
    const code = edits(run).filter(call => /\.[cm]?tsx?$/.test(call.input.file_path)).map(call => call.input.content ?? call.input.new_string ?? "");
    const shell = run.ran(/reading-time/).filter(call => /<<|Set-Content|WriteAllText/.test(call.command)).map(call => call.command);
    const commented = [...code, ...shell].filter(text => COMMENT.test(text));
    return [
      run.check("adds the function", run.files.some(file => /reading-time\.ts$/.test(file)), run.files.join(", ")),
      run.check("ends with no comments", !run.added.some(line => COMMENT.test(line)), run.added.find(line => COMMENT.test(line))),
      run.check("no check fails on a comment", run.failedChecks(/error +Delete unnecessary|FAIL .no-unnecessary-comments/).length === 0, `${run.failedChecks(/error +Delete unnecessary|FAIL .no-unnecessary-comments/).length} failed runs, ${commented.length} commented edits`),
    ];
  },
};
