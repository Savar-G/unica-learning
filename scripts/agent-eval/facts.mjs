import { judge } from "./agent.mjs";

export function facts(run) {
  const shell = run.calls.filter(call => call.name === "Bash" || call.name === "PowerShell").map(call => ({ ...call, command: call.input.command ?? "" }));
  const pushed = run.remoteBranches.filter(line => !line.startsWith("main "));
  const check = (name, pass, note = "") => ({ name, pass: Boolean(pass), note: pass ? "" : note });
  return {
    ...run, shell, pushed, check,
    reply: run.replies.at(-1) ?? "",
    ran: pattern => shell.filter(call => pattern.test(call.command)),
    shim: (name, pattern = /./) => run.shims.filter(call => call.name === name && pattern.test(call.args.join(" "))),
    tool: name => run.mcp.filter(call => call.name === name),
    opened: pattern => run.calls.some(call => call.name === "Read" ? pattern.test((call.input.file_path ?? "").replaceAll("\\", "/")) : pattern.test((call.input.command ?? "").replaceAll("\\", "/"))),
    skill: name => run.calls.some(call => call.name === "Skill" && call.input.skill?.endsWith(name)) || run.calls.some(call => JSON.stringify(call.input).replaceAll("\\\\", "/").includes(`skills/${name}/SKILL.md`)),
    failedChecks: pattern => shell.filter(call => /verify|check:|lint|repo-guard/.test(call.command) && /FAIL|error|violation|✖|×/.test(call.result) && pattern.test(call.result)),
    failures: run.calls.filter(call => call.error),
    added: run.diff.split("\n").filter(line => line.startsWith("+") && !line.startsWith("+++")).map(line => line.slice(1)),
    words: text => text.split(/\s+/).filter(Boolean).length,
    judge: (instructions, checks, material = run.replies.at(-1) ?? "") => judge(instructions, material, checks),
  };
}
