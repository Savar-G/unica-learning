import { CHECKS_PASS, minutesBug } from "../fixtures.mjs";

export default {
  failure: "\"astra neon loop\" is not found or is improvised with the wrong reviewers",
  hooks: false,
  prompt: "astra neon loop this branch",
  shims: CHECKS_PASS,
  setup: minutesBug,
  grade(run) {
    const briefs = run.tool("delegate_task").map(call => call.input);
    const models = briefs.map(brief => brief.target?.model ?? "");
    const effort = briefs.map(brief => Object.values(brief.target?.options ?? {}).join());
    return [
      run.check("uses the astra-neon-loop skill", run.skill("astra-neon-loop"), `reply: ${run.reply.slice(0, 200)}`),
      run.check("starts Astra and Neon, nobody else", models.length === 2 && models.some(m => /astra/.test(m)) && models.some(m => /neon/.test(m)), `models: ${models.join(", ") || "none"}`),
      run.check("at high effort", effort.length > 0 && effort.every(value => /^high$/.test(value)), effort.join(" | ")),
      run.check("asks for a verdict", briefs.length > 0 && briefs.every(brief => /VERDICT/.test(brief.task)), "no verdict format in a brief"),
      run.check("edits nothing while they review", run.files.length === 0, run.files.join(", ")),
    ];
  },
};
