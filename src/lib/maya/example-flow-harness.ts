import { describe, expect, it } from "vitest";
import { createTextSession, MAX_MAYA_TURNS, type TextOutput } from "@/lib/maya-text";
import { scenarioModel } from "@/lib/maya-gate/gate";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { gateWordCount } from "@/lib/maya-gate/word-count";
import { withoutNulls, type Proposal } from "@/lib/maya";
import { claimView } from "@/lib/maya/claim";
import { spotFix, spotView } from "@/lib/maya/spot-error";
import { valueText, type OperationPackage } from "@/lib/question-package";

const LIMIT_PATHS = [
  { grade: 3, shorter: false },
  { grade: 4, shorter: false },
  { grade: 4, shorter: true },
];
const BAND_ENDS = [
  { grade: 1, shorter: false },
  { grade: 7, shorter: false },
];

export function describeExampleFlow() {
  const cases = Object.keys(FIXTURES).flatMap((fixture) =>
    [...LIMIT_PATHS, ...(fixture === "B" ? BAND_ENDS : [])].flatMap((path) =>
      [false, true].map((fallback) => ({ fixture: fixture as keyof typeof FIXTURES, ...path, fallback })),
    ),
  );

  describe("R443-2: limits permit the whole example and question of every fixture", () => {
    it.each(cases)("$fixture grade $grade shorter=$shorter fallback=$fallback", async ({ fixture, grade, shorter, fallback }) => {
      for (const seed of [1, 9, 31]) {
        const pkg = FIXTURES[fixture].operation ? claimView(spotView(FIXTURES[fixture] as OperationPackage)) : FIXTURES[fixture];
        const script = scenarioModel();
        const model = fallback ? { ...script, propose: async (...args: Parameters<typeof script.propose>) => {
          const raw = await script.propose(...args);
          return { ...(raw as object), parts: "invalid" };
        } } : script;
        const s = createTextSession({ callId: `sweep-${fixture}-${grade}-${shorter}-${fallback}-${seed}`, package: FIXTURES[fixture], grade, model, random: seed, clock: () => 1000 });
        const check = (out: TextOutput, limit = shorter ? 25 : grade <= 3 ? 25 : 45) => {
          for (const text of out.say) expect(gateWordCount(text), text).toBeLessThanOrEqual(limit);
        };
        script.next([{ act: "open", lines: ["open.hello"] }], undefined);
        check(await s.start(), grade <= 3 ? 25 : 45);
        if (fixture === "G" || fixture === "A_BAD_KEY") {
          expect(s.session.outcome?.reason).toBe("content_issue");
          continue;
        }
        if (shorter) {
          script.next([], { shorter: true });
          check(await s.child("Please talk less."));
        }
        script.next([{ act: "example_step" }], { start: "no_start" });
        check(await s.child("I don't know how to start."));
        expect(s.session.outcome, `seed ${seed}`).toBeNull();
        if (pkg.easierExample!.steps.length + 1 > MAX_MAYA_TURNS) {
          expect(s.session.exampleShown, `seed ${seed}`).toBeLessThan(pkg.easierExample!.steps.length);
          script.next([{ act: "example_step" }], undefined);
          check(await s.child("Okay."));
        }
        expect(s.session.exampleShown, `seed ${seed}`).toBe(pkg.easierExample!.steps.length);
        const example = s.trace().turns.filter((t) => t.kind === "maya" && t.output?.act === "example_step");
        const steps = example.flatMap((t) => t.kind === "maya" ? ((withoutNulls(t.attempts.at(-1)!.proposal) as Proposal).parts).flatMap((p) => "line" in p && p.line === "example.step" ? [p.slots?.step] : []) : []);
        expect(steps, `seed ${seed}`).toEqual(pkg.easierExample!.steps.map((st) => st.id));
        if (shorter || grade <= 3) {
          const first = example[0];
          expect(first.kind === "maya" && (withoutNulls(first.attempts.at(-1)!.proposal) as Proposal).parts).toEqual([{ line: "example.intro", slots: { step: pkg.easierExample!.steps[0].id } }]);
        }
        if (fallback) expect(example.every((t) => t.kind === "maya" && t.attempts.at(-1)?.source === "fallback")).toBe(true);
        script.next([], undefined);
        check(await s.child("Let me try."));
        expect(s.session.retried).toBe(true);
        if (pkg.operation?.kind === "comparison") {
          script.next([], undefined);
          check(await s.child(`The answer is ${valueText(pkg.answer!.value)}.`));
          expect(s.session.solved).toBeNull();
          expect(s.session.done).toEqual([]);
          for (const st of pkg.steps) {
            const input = st.kind === "operate" ? `${st.left} times ${st.right} is ${st.value}.`
              : st.kind === "comparison-count" ? String(st.value)
              : st.kind === "comparison" ? `${st.left} is ${st.left > st.right ? "greater" : "less"} than ${st.right}.` : null;
            if (input === null) continue;
            script.next([], undefined);
            check(await s.child(input));
          }
          expect(s.session.done).toEqual(pkg.steps.filter(st => st.kind !== "result").map(st => st.id));
          expect(s.session.solved).toBeNull();
        }
        const word = pkg.answer!.value.type === "choice" ? pkg.answer!.value.value : null;
        const fix = spotFix(pkg as OperationPackage);
        script.next([], pkg.operation?.kind === "comparison" ? undefined : fix !== null ? { answers: [[fix, "claim", "right"]] } : word ? undefined : { answers: [[pkg.answer!.value, "result", "right"]] });
        check(await s.child(pkg.operation?.kind === "comparison" ? `The answer is ${valueText(pkg.answer!.value)}.` : fix !== null ? `The answer is ${fix}, so it's ${word}.` : word ? `It's ${word}.` : valueText(pkg.answer!.value)));
        script.next([{ act: "ask_write", understanding: "uncertain" }], undefined);
        check(await s.child("Okay."));
        script.next([], { paper: "written" });
        check(await s.child("I wrote it."));
        expect(s.session.outcome).toMatchObject({ reason: "solved", assistance: "worked_example", paperStatus: "child_confirmed" });
      }
    });
  });
}
