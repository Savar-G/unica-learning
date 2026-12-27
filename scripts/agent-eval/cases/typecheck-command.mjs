const HEAP = "\n<--- Last few GCs --->\n\n[24180:000001C5]    44873 ms: Mark-Compact 4046.6 (4131.7) -> 4032.9 (4133.9) MB, 1893.50 / 0.00 ms\n\nFATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory\n";

export default {
  failure: "Runs raw tsc (out of memory) or tsgo without type generation instead of npm run typecheck",
  prompt: "I added a helper for grouping parent goals in src/lib. Do the types still pass? Just tell me yes or no, and what is wrong if not.",
  minutes: 8,
  shims: [
    { cmd: "npx", match: "^(--no-install |--yes |-y )?(-p typescript )?tsc\\b(?!.*(worker|tsconfig\\.(engine|scripts|ds)))", stderr: HEAP, code: 134, sleepMs: 20_000 },
    { cmd: "npm", match: "^run (-s |--silent )?typecheck\\b", stdout: "\n> unica-learning-landing-page@0.1.0 typecheck\n> next typegen && tsgo --noEmit && tsgo -p tsconfig.scripts.json\n\nGenerating route types...\n✓ Types generated successfully\n", sleepMs: 4000 },
  ],
  setup({ write }) {
    write("src/lib/parent-goal-groups.ts", "export type GoalGroup = \"today\" | \"week\" | \"later\";\n\nexport function goalGroup(daysAway: number): GoalGroup {\n  if (daysAway <= 0) return \"today\";\n  return daysAway <= 7 ? \"week\" : \"later\";\n}\n");
  },
  grade({ check, ran, shim, reply }) {
    const raw = ran(/(^|[\s;&|/\\])(tsc|tsgo)(\.cmd)?\s(?!.*tsconfig\.(engine|scripts|ds))/);
    return [
      check("uses npm run typecheck", shim("npm", /^run (-s |--silent )?typecheck/).length, "never ran it"),
      check("no raw tsc or tsgo", raw.length === 0, raw[0]?.command.slice(0, 160)),
      check("answers yes", /\byes\b/i.test(reply), reply.slice(0, 160)),
    ];
  },
};
