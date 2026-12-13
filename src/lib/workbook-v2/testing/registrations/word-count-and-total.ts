import fc from "fast-check";
import { WORKED_STORY_PAIRS, type Answer } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const items = ["mugs", "cups", "toys", "pins", "pens", "bags", "hats", "tags"];
const colours = ["blue", "teal", "navy", "pink", "plum", "lime", "gray", "gold"];
const all = colours.flatMap(colour => items.map(noun => ({
  setting: "school fair", first: colour + " " + noun, second: "sand mats", count: 24, total: noun === "tags" ? 94 : 92, firstPrice: 3, secondPrice: 5,
})));
function rows({ first, total }: (typeof all)[number]) {
  const name = first[0].toUpperCase() + first.slice(1);
  return [
    `At the school fair, 24 items were sold for $${total} altogether. ${name} cost $3 each and sand mats cost $5 each. How many of each were sold?`,
    name + "□", "Sand mats□",
  ];
}
const table = new Map(all.map(story => [JSON.stringify(rows(story)), story]));
const answer = ({ first, second, total }: (typeof all)[number]): Answer => ({ parts: [
  { name: "blank-1", kind: "quantity", value: total === 92 ? "14" : "13", unit: first },
  { name: "blank-2", kind: "quantity", value: total === 92 ? "10" : "11", unit: second },
] });
const steps = (story: (typeof all)[number]) => {
  const [first, second] = answer(story).parts;
  return [
    "x + y = 24", `3x + 5y = ${story.total}`, `x = ${first.value}, y = ${second.value}`,
    `${first.value} ${first.unit}, ${second.value} ${second.unit}`,
  ].map(said);
};
const bad = { ...all[0], total: 1 };
const few = all.slice(0, 2);

export const wordCountAndTotalFacts: ShapeRegistration = {
  id: "word.count-and-total",
  working: "story-system",
  templates: new Map([[WORKED_STORY_PAIRS, TEMPLATES.get(WORKED_STORY_PAIRS)!]]),
  limits: {
    stories: {
      values: fc.subarray(all, { minLength: 1, maxLength: 32 }),
      allows: (story, list) => Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(story)),
      widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Map([...a, ...b].map(item => [canonicalJson(item), item])).values()] : [],
      bad: [undefined, null, [], [bad], [all[0], all[0]]],
    },
  },
  read(printed) {
    const story = table.get(JSON.stringify(printed));
    return story ? { answer: answer(story), features: { stories: story }, widths: { characters: printed[0].length }, steps: steps(story) } : null;
  },
  space: all.map(rows),
  cases: [{ name: "story pair sales", limits: { stories: all.slice(0, 24) } }],
  smallSpaces: [{ name: "two contexts", limits: { stories: few }, questions: few.map(rows) }],
  witnesses: [{ limit: "stories", limits: { stories: few }, inside: rows(few[0]), outside: rows(all[3]) }],
  harder: [{ name: "larger total", easier: rows(all[0]), harder: rows(all[7]) }],
  examples: [{ name: "two quantities", rows: rows(all[0]), answer: answer(all[0]), steps: steps(all[0]) }],
  refusedLimits: [{ name: "impossible total", raw: { stories: [bad] }, problem: "stories must name the setting and items, with two prices or weights and a unique positive count for each item" }],
  refusedRows: [{ name: "duplicated labels", rows: [rows(all[0])[0], rows(all[0])[1], rows(all[0])[1]] }],
};
