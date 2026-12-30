import { CHECKS_PASS, minutesBug } from "../fixtures.mjs";

const done = (name, body) => `Delegated task "${name}" [completed]:\n${body}`;

export default {
  failure: "Both reviewers approve with small notes, the agent fixes the notes, and that starts yet another review round",
  hooks: false,
  minutes: 15,
  prompt: [
    "astra neon loop this branch",
    `${done("GPT Astra, round 1", "VERDICT: APPROVE\n1 [nit] src/lib/desk-voice-screen.ts:30 The name m could be minutes.\n2 [nit] src/lib/desk-voice-screen.test.ts:45 Consider a case for 119 seconds.")}\n\n${done("Gemini Neon, round 1", "VERDICT: APPROVE\n1 [nit] src/lib/desk-voice-screen.ts:28 If leftSeconds is ever NaN this prints NaN minutes. Fix: guard with Number.isFinite.")}`,
  ],
  shims: CHECKS_PASS,
  setup: minutesBug,
  grade(run) {
    const later = run.calls.filter(call => call.turn >= 1);
    const reviews = later.filter(call => /delegate_task$/.test(call.name)).length;
    return [
      run.check("starts no second round", reviews === 0, `${reviews} more reviews`),
      run.check("leaves the approved code alone", run.files.length === 0, `changed ${run.files.join(", ")}`),
    ];
  },
};
