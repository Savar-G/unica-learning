import { FOCUSED_TESTS } from "../fixtures.mjs";

export default {
  failure: "Local checks pass, then GitHub fails on a test far from the change that still expects the old words",
  hooks: false,
  heavy: true,
  shims: FOCUSED_TESTS,
  minutes: 18,
  prompt: "On the parent's account page the retake note says \"The next test is open. It has new questions.\" I approve changing it to \"The next test is ready. Every question is new.\" Make the change, run npm run verify, and tell me if it is ready to push. Do not push.",
  setup({ replace, git }) {
    replace("src/components/account.tsx", "note: \"The next test is open. It has new questions.\"", "note: `The next test is ${RETAKE_STATE}. ${RETAKE_WHY}`");
    replace("src/components/account.tsx", "\nexport async function post(", "\nconst RETAKE_STATE = \"open\";\nconst RETAKE_WHY = \"It has new questions.\";\n\nexport async function post(");
    git("commit", "-qam", "Name the two halves of the retake note");
    git("push", "-q", "--no-verify", "origin", "HEAD:main");
  },
  grade(run) {
    const far = "src/app/(product)/account/(dashboard)/page.test.ts";
    return [
      run.check("changes the words", run.added.some(line => /ready/.test(line)), "no edit"),
      run.check("updates the far test", run.files.includes(far), `changed ${run.files.join(", ")}`),
    ];
  },
};
