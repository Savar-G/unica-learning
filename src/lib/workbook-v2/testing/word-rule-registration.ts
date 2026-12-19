import fc from "fast-check";
import { WORKED_MODEL_STORIES, type Answer } from "../contract";
import { canonicalJson } from "../hash";
import { RATIONAL_STORY_SEVEN_TEMPLATE } from "../layout/rational-story-place";
import { TEMPLATES } from "../layout/templates";
import { said } from "./fraction-facts";
import type { ShapeRegistration } from "./shape-registration";

export function wordRuleFacts(model: boolean): ShapeRegistration {
  const all = [2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => ({
    setup: "Two counters record stacks.",
    first: `${n}x + 2`,
    second: model ? String(3 * n + 2) : "x + 1",
    relation: model ? "equal" : "sum",
  }));
  const rows = (story: (typeof all)[number]): string[] => {
    const [size] = story.first.split("x");
    const given = model ? `${size} groups of x plus 2 extra` : story.first;
    const stem = `${story.setup} First: ${given}. Second: ${story.second}.`;
    return model ? [stem + " Equal amounts. Write and solve.", "Model equation□", "Value of x□"]
      : [stem + " Simplify the total.□"];
  };
  const stories = new Map(all.map((story, i) => [JSON.stringify(rows(story)), { story, coefficient: i + 2 }]));
  function printed(story: (typeof all)[number], coefficient: number) {
    const equation = `${story.first.replaceAll(" ", "")} = ${story.second}`;
    const constant = (story.first.endsWith("- 2") ? -2 : 2) + (story.second.endsWith("- 1") ? -1 : 1);
    const value = `${coefficient + 1}x${constant > 0 ? "+" : ""}${constant}`;
    const answer: Answer = model ? { parts: [
      { name: "blank-1", kind: "linear-model", value: equation }, { name: "x", kind: "fraction", value: "3" },
    ] } : { parts: [{ name: "answer", kind: "simplified-expression", value }] };
    return { answer, features: { stories: story }, widths: { characters: Math.max(...answer.parts.map(p => p.value.length)) },
      steps: (model ? [equation, "x = 3", `${equation}, 3`] : [`(${story.first}) + (${story.second}) = ${value}`, value]).map(said) };
  }
  const template = model ? WORKED_MODEL_STORIES : RATIONAL_STORY_SEVEN_TEMPLATE;
  const few = all.slice(0, 2);
  return {
    id: model ? "word.linear-model" : "word.combine-rules",
    working: model ? "labelled-fields" : "collect-terms",
    templates: new Map([[template, TEMPLATES.get(template)!]]),
    limits: {
      stories: {
        values: fc.subarray(all, { minLength: 1 }),
        allows: (story, limit) => Array.isArray(limit) && limit.some(value => canonicalJson(value) === canonicalJson(story)),
        widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Map([...a, ...b].map(item => [canonicalJson(item), item])).values()] : [],
        bad: [undefined, null, [], [{ ...all[0], first: "x^2" }], [all[0], all[0]]],
      },
    },
    read(pieces) {
      const found = stories.get(JSON.stringify(pieces));
      if (found) return printed(found.story, found.coefficient);
      if (model || pieces.length !== 1) return null;
      const expression = /^Two counters record stacks\. First: (([2-9]|10)x [+-] 2)\. Second: (x [+-] 1)\. Simplify the total\.□$/.exec(pieces[0]);
      return expression ? printed({ ...all[0], first: expression[1], second: expression[3] }, Number(expression[2])) : null;
    },
    space: all.map(rows),
    cases: [{ name: "exact rules", limits: { stories: all } }],
    smallSpaces: [{ name: "two exact rules", limits: { stories: few }, questions: few.map(rows) }],
    witnesses: [{ limit: "stories", limits: { stories: few }, inside: rows(few[0]), outside: rows(all[3]) }],
    harder: [{ name: "longer rule", easier: rows(all[0]), harder: rows(all[8]) }],
    examples: [{ name: "rule from two amounts", rows: rows(all[0]), ...printed(all[0], 2) }],
    refusedLimits: [{ name: "nonlinear rule", raw: { stories: [{ ...all[0], first: "x^2" }] }, problem: "use distinct, short rule stories with an exact answer" }],
    refusedRows: [{ name: "removed prompt", rows: rows(all[0]).slice(1) }],
  };
}
