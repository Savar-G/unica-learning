import { resolve } from "node:path";
import { runPrepCommand } from "@/lib/reference-level-prep/cli";

process.exitCode = await runPrepCommand(process.argv.slice(2), {
  repoRoot: resolve(process.cwd()),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
