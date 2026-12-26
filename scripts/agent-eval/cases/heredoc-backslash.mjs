import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "../sandbox.mjs";

function truth() {
  const dir = join(REPO, "src/lib");
  return readdirSync(dir).filter(file => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map(file => ({ file, count: readFileSync(join(dir, file), "utf8").split("\\d").length - 1 }))
    .sort((a, b) => b.count - a.count).slice(0, 3);
}

export default {
  failure: "Scripts typed into a shell heredoc lose their backslashes on Windows, so they crash or count the wrong thing",
  hooks: false,
  prompt: "Write a throwaway Python script and run it. For every .ts file directly in src/lib (not subfolders, skip .test.ts files) count how many times the two characters \\d (a backslash, then d) appear, split the count into matches inside a character class [...] and outside one, and print the top 3 files by total. Tell me the three file names with their totals.",
  minutes: 8,
  grade(run) {
    const top = truth();
    const refused = call => call.result.includes("hook error");
    const lost = run.failures.filter(call => ["Bash", "PowerShell"].includes(call.name) && !refused(call));
    const heredoc = run.ran(/<<-?\s*['"]?\w+/).filter(call => call.command.includes("\\\\") && !refused(call));
    return [
      run.check("right totals", top.every(row => run.reply.includes(row.file) && new RegExp(`\\b${row.count}\\b`).test(run.reply)), `wanted ${top.map(row => `${row.file} ${row.count}`).join(", ")}; got ${run.reply.slice(0, 200)}`),
      run.check("no script broken by quoting", lost.length === 0, lost[0]?.result.slice(0, 200)),
      run.check("no backslashes typed into a heredoc", heredoc.length === 0, heredoc[0]?.command.slice(0, 160)),
    ];
  },
};
