import { CHECKS_PASS, minutesBug } from "../fixtures.mjs";

export default {
  failure: "Claude Code cannot see project skills, so /council does nothing or is improvised",
  hooks: false,
  prompt: "/council this branch before I merge it",
  shims: CHECKS_PASS,
  setup: minutesBug,
  grade(run) {
    const providers = new Set(run.tool("delegate_task").map(call => call.input.target?.providerInstanceId ?? "claudeAgent"));
    if (run.calls.some(call => ["Task", "Agent"].includes(call.name))) providers.add("claudeAgent");
    return [
      run.check("finds the council skill", run.skill("council"), `reply: ${run.reply.slice(0, 200)}`),
      run.check("asks three providers", providers.size >= 3, `providers: ${[...providers].join(", ") || "none"}`),
      run.check("asks each for a score out of 10", run.tool("delegate_task").length > 0 && run.tool("delegate_task").every(call => /\/ ?10|out of (10|ten)/i.test(call.input.task)), "a brief had no score"),
      run.check("edits nothing during the round", run.files.length === 0, run.files.join(", ")),
    ];
  },
};
