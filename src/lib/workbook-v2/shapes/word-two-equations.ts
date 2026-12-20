import { answerLine, greatestCommonDivisor, type Answer, type FieldsFace } from "../contract";
import { readPairedMixtures } from "./mixture-story";
import { fieldForms } from "./field-forms";
import { fraction } from "./fraction";
import { workedLinearSystemSteps } from "./linear-system";
import { readPrintedTwoQuantities } from "./printed-two-quantity-story";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Pair = [number, number];
type Equation = [first: number, second: number, total: number];
interface Story {
  names: [string, string];
  rows: [Equation, Equation];
  grams?: true;
  perItem?: true;
  countsInContainers?: true;
  percent?: true;
  removed?: Pair;
  writtenRows?: [string, string];
}
interface Question { prompt: string }
interface Limits { prompts: string[] }

const label = String.raw`([a-z]+(?: [a-z]+){0,2})`;
const number = String.raw`([1-9]\d{0,2})`;
const mixtures = new RegExp(String.raw`^${number} ${label} and ${number} of the ${label} weigh ${number} g\. ${number} of the \2 and ${number} \4 weigh ${number} g\. (?:Find each item\x27s weight\.|Write an equation for each mix\. Find the weight of each kind in grams\.)$`);
const differences = new RegExp(String.raw`^There are ${number} ${label} and ${label} altogether\. There are ${number} more \2 than \3\. How many are there of each kind\?$`);
const paired = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. After pairing one of each, ${number} \2 remain\. Find the counts\.$`);
const singular = (name: string) => name.replace(/ies$/, "y").replace(/(?<!ss)s$/, "");
function pairedCounts(prompt: string) {
  const match = /^There are ([1-9]\d{0,2}) (.+?) and (.+?) in all\. Each (.+?) pairs with one (.+?), and ([1-9]\d{0,2}) (.+?) are left over\. Find the counts\.$/.exec(prompt);
  if (!match) return null;
  const [full, total, first, second, partner, pairedWith, extra, leftovers] = match;
  return singular(first) === pairedWith && singular(second) === partner && first === leftovers
    ? [full, total, first, second, extra] : null;
}
const donation = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. After donating ${number} \2, the counts match\. Find the original counts\.$`);
const containers = new RegExp(String.raw`^A ${label} and its ${label} weigh ${number} grams\. After one (half|third|quarter) of the \2 is used, the \1 and the rest weigh ${number} grams\. Find the weights of the \1 and all the \2 before any was used\.$`);
const containersLeft = new RegExp(String.raw`^A ${label} and its ${label} weigh ${number} grams\. With one (half|third|quarter) of the \2 left, they weigh ${number} grams\. Find the original weights of the \1 and the \2\.$`);
const percentages = new RegExp(String.raw`^A club has ${number} ${label} and ${label}\. It donates ${number}% of the \2 and ${number}% of the \3, for ${number} items\. How many of each kind did it have before the donation\?$`);
const storedPercentages = new RegExp(String.raw`^A shop has ${number} ${label} and ${label}\. It displays ${number}% of the \2 and ${number}% of the \3\. The other ${number} items are in storage\. Find the original counts\.$`);
const changes = new RegExp(String.raw`^A stall sold ${number} ${label} and ${label} last year\. Sales of \2 rose ${number}% and sales of \3 fell ${number}%\. It sold ${number} this year\. (?:Find last year\x27s counts\.|How many of each did the stall sell last year\?)$`);
const relativeChanges = new RegExp(String.raw`^A stall sold ${number} ${label} and ${label} last year\. Sales of \2 rose ${number}% and sales of \3 fell ${number}%\. It sold ${number} (more|fewer) items this year\. Find last year\x27s counts\.$`);
const denominatorOf = { half: 2, third: 3, quarter: 4 } as const;

const movement = new RegExp(String.raw`^The ${label} and ${label} held ${number} items altogether\. Move ${number} from the \1 to the \2 and their counts match\. Find the original counts\.$`);
const removals = new RegExp(String.raw`^The ${label} and ${label} held ${number} items in all\. Remove ${number} from the \1 and ${number} from the \2\. The counts match\. Find the original counts\.$`);
const doubling = new RegExp(String.raw`^The ${label} and ${label} held ${number} items in all\. Add ${number} to the \1 and it holds twice as many as the \2\. Find the original counts\.$`);
const money = String.raw`\$([1-9]\d{0,2}\.\d\d)`;
const shopPricing = new RegExp(String.raw`^The same bunch of ${label} and ${label} was priced at two shops\. At the first shop, \1 cost ${money} each and \2 cost ${money} each, for ${money} in all\. At the second shop, \1 cost ${money} each and \2 cost ${money} each, for ${money} in all\. How many \1 and how many \2 are in the bunch\?$`);
const pricing = new RegExp(String.raw`^Two orders had the same counts of ${label} and ${label}\. One cost ${money} at ${money} and ${money} each\. The other cost ${money} at ${money} and ${money} each\. Find the counts\.$`);
const simpleRatio = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. There are ([1-9])/([2-9]) as many \2 as \3\. Find the counts\.$`);
const equalGroups = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. Divide the \3 into ([2-9]) equal groups\. The number of \2 matches one group\. Find the counts\.$`);
const ratioPairs = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. For every ([2-8]) \2 there are ([3-9]) \3\. Find the counts\.$`);
const deliveredRatio = new RegExp(String.raw`^There were ([1-9])/([2-9]) as many ${label} as ${label}\. Then ${number} \3 and ${number} \4 arrived, making ${number} in all\. Find the original counts\.$`);
const affine = new RegExp(String.raw`^There are ${number} ${label} and ${label} altogether\. The number of \2 is ([2-9]) times the number of \3, plus ${number}\. Find the counts\.$`);
const extras = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. Put ([2-9]) \2 with each of the \3\. This leaves ${number} \2\. Find the counts\.$`);
const shortfall = new RegExp(String.raw`^There are ${number} ${label} and ${label} in all\. To put ([2-9]) \2 in each of the \3, you need ${number} more \2\. Find the counts by substitution\.$`);
const cents = (price: string) => Number(price.replace(".", ""));

function relationalStory(prompt: string): Story | null {
  const moved = movement.exec(prompt);
  if (moved) {
    const [, first, second, total, movedItems] = moved;
    return { names: [first, second], countsInContainers: true,
      rows: [[1, 1, Number(total)], [1, -1, 2 * Number(movedItems)]],
      writtenRows: [`x + y = ${total}`, `x - ${movedItems} = y + ${movedItems}`] };
  }
  const removed = removals.exec(prompt);
  if (removed) {
    const [, first, second, total, left, right] = removed;
    if (left === right) return null;
    return { names: [first, second], countsInContainers: true,
      rows: [[1, 1, Number(total)], [1, -1, Number(left) - Number(right)]],
      writtenRows: [`x + y = ${total}`, `x - ${left} = y - ${right}`], removed: [Number(left), Number(right)] };
  }
  const doubled = doubling.exec(prompt);
  if (doubled) {
    const [, first, second, total, added] = doubled;
    return { names: [first, second], countsInContainers: true,
      rows: [[1, 1, Number(total)], [1, -2, -Number(added)]],
      writtenRows: [`x + y = ${total}`, `x + ${added} = 2y`] };
  }
  const shops = shopPricing.exec(prompt);
  const prices = shops ? [shops[0], shops[1], shops[2], shops[5], shops[3], shops[4], shops[8], shops[6], shops[7]] : pricing.exec(prompt);
  if (prices) {
    const [, first, second, total, a, b, other, c, d] = prices;
    return { names: [first, second], rows: [[cents(a), cents(b), cents(total)], [cents(c), cents(d), cents(other)]],
      writtenRows: [`${a}x + ${b}y = ${total}`, `${c}x + ${d}y = ${other}`] };
  }
  const grouped = equalGroups.exec(prompt);
  const simple = simpleRatio.exec(prompt) ?? ratioPairs.exec(prompt) ??
    (grouped && [grouped[0], grouped[1], grouped[2], grouped[3], "1", grouped[4]]);
  if (simple) {
    const [, total, first, second, a, b] = simple;
    if (Number(a) >= Number(b)) return null;
    return { names: [first, second], rows: [[1, 1, Number(total)], [Number(b), -Number(a), 0]],
      writtenRows: [`x + y = ${total}`, `x = ${a}/${b} × y`] };
  }
  const arrived = deliveredRatio.exec(prompt);
  if (arrived) {
    const [, a, b, first, second, extraX, extraY, total] = arrived;
    if (Number(a) >= Number(b)) return null;
    return { names: [first, second], rows: [[1, 1, Number(total) - Number(extraX) - Number(extraY)], [Number(b), -Number(a), 0]],
      writtenRows: [`x + y + ${extraX} + ${extraY} = ${total}`, `x = ${a}/${b} × y`] };
  }
  const fewer = shortfall.exec(prompt);
  const substituted = fewer ?? extras.exec(prompt) ?? affine.exec(prompt);
  if (!substituted) return null;
  const [, total, first, second, multiplier, extra] = substituted;
  return { names: [first, second], rows: [[1, 1, Number(total)], [1, -Number(multiplier), Number(extra) * (fewer ? -1 : 1)]],
    writtenRows: [`x + y = ${total}`, `x = ${multiplier}y ${fewer ? "-" : "+"} ${extra}`] };
}


function parse(prompt: string): Story | null {
  if (prompt.length > 240 && !shopPricing.test(prompt)) return null;
  const mixed = mixtures.exec(prompt);
  if (mixed) {
    const [, a, first, b, second, total, c, d, other] = mixed;
    if (Math.max(Number(a), Number(b), Number(c), Number(d)) > 9) return null;
    return { names: [first, second], rows: [[Number(a), Number(b), Number(total)], [Number(c), Number(d), Number(other)]], grams: true, perItem: true };
  }
  const recovered = readPairedMixtures(prompt);
  if (recovered) return { ...recovered, grams: true, perItem: true };
  const difference = differences.exec(prompt) ?? pairedCounts(prompt) ?? paired.exec(prompt) ?? donation.exec(prompt);
  if (difference) {
    const [, total, first, second, extra] = difference;
    return { names: [first, second], rows: [[1, 1, Number(total)], [1, -1, Number(extra)]] };
  }
  const leftInContainer = containersLeft.exec(prompt);
  const container = leftInContainer ?? containers.exec(prompt);
  if (container) {
    const [, first, second, total, used, left] = container;
    const denominator = denominatorOf[used as keyof typeof denominatorOf];
    return { names: [first, second], rows: [[1, 1, Number(total)], [denominator, leftInContainer ? 1 : denominator - 1, denominator * Number(left)]], grams: true };
  }
  const donated = percentages.exec(prompt);
  const stored = storedPercentages.exec(prompt);
  const sold = changes.exec(prompt);
  const relative = relativeChanges.exec(prompt);
  const percent = donated ?? stored ?? sold ?? relative;
  if (!percent) return relationalStory(prompt);
  const [, total, first, second, a, b, other, direction] = percent;
  if (Number(a) >= 100 || Number(b) >= 100) return null;
  const [c, d] = donated ? [Number(a), Number(b)] : stored ? [100 - Number(a), 100 - Number(b)] : [100 + Number(a), 100 - Number(b)];
  const secondTotal = relative ? Number(total) + (direction === "more" ? 1 : -1) * Number(other) : Number(other);
  return { names: [first, second], rows: [[1, 1, Number(total)], [c, d, 100 * secondTotal]], percent: true };
}

function valid(story: Story, values: Pair) {
  return story.names[0] !== story.names[1] &&
    story.names.every(name => name.length + (story.grams ? 4 : 0) <= 24) &&
    values.every(value => Number.isInteger(value) && value > 0 && value <= 999) &&
    (!story.removed || values.every((value, i) => value > story.removed![i])) &&
    (!story.percent || values.every((value, i) => (value * story.rows[1][i]) % 100 === 0));
}

function valuesOf(story: Story): Pair | null {
  const [[a, b, total], [c, d, other]] = story.rows;
  const determinant = a * d - b * c;
  if (!determinant) return null;
  const values: Pair = [(total * d - b * other) / determinant, (a * other - c * total) / determinant];
  return valid(story, values) ? values : null;
}

const nameOf = (i: number) => `blank-${i + 1}`;
const labels = (story: Story) => story.names.map(name => name[0].toUpperCase() + name.slice(1) + (story.grams ? " (g)" : ""));
const key = (story: Pick<Story, "names" | "grams">, values: Pair): Answer => ({ parts: story.names.map((unit, i) => ({
  name: nameOf(i), kind: "quantity", value: String(values[i]), unit: story.grams ? "g" : unit,
})) });

function answer({ prompt }: Question): Answer {
  const story = parse(prompt)!;
  return key(story, valuesOf(story)!);
}

function face({ prompt }: Question): FieldsFace {
  return { kind: "fields", prompt, rows: labels(parse(prompt)!).map((label, i) => ({ label, blank: nameOf(i) })) };
}

function solveAgain([prompt = "", ...answerRows]: readonly string[]) {
  const read = readPrintedTwoQuantities(prompt, answerRows);
  return read ? { question: { prompt }, answer: key(read, read.values) } : null;
}

function equationText([a, b, total]: Equation) {
  const coefficient = (value: number) => value === 1 ? "" : value === -1 ? "-" : value;
  return `${coefficient(a)}x ${b < 0 ? "-" : "+"} ${coefficient(Math.abs(b))}y = ${total}`;
}

function writtenFraction(value: number) {
  const reduced = fraction(value, 100);
  return reduced.bottom === 1 ? String(reduced.top) : `(${reduced.top}/${reduced.bottom})`;
}

function storyWork(story: Story, x: number, y: number) {
  const [first, second] = story.rows;
  if (story.percent) {
    const [firstRate, secondRate, scaledTotal] = second;
    const base = Math.min(firstRate, secondRate);
    const difference = Math.abs(firstRate - secondRate);
    const remainder = (scaledTotal - base * first[2]) / 100;
    const [found, value, other, remaining] = firstRate > secondRate ? ["x", x, "y", y] : ["y", y, "x", x];
    return [
      `Write the percents as fractions: ${writtenFraction(firstRate)}x + ${writtenFraction(secondRate)}y = ${scaledTotal / 100}.`,
      `Subtract ${writtenFraction(base)} times (1) from (2): ${writtenFraction(difference)}${found} = ${remainder}, so ${found} = ${value}.`,
      `Use (1): ${other} = ${first[2]} - ${value} = ${remaining}.`,
    ];
  }
  const isolated = story.writtenRows?.[1].match(/^x = (.+)$/)?.[1];
  if (isolated) {
    const [a, b, total] = second;
    const multiplier = fraction(a - b, a);
    const written = multiplier.bottom === 1 ? String(multiplier.top) : `(${multiplier.top}/${multiplier.bottom})`;
    return [
      `Substitute: (${isolated}) + y = ${first[2]}; ${written}y = ${first[2] - total / a}, so y = ${y}.`,
      `Put y = ${y} into (2) to get x = ${x}.`,
    ];
  }
  const normalized: [Equation, Equation] = story.rows.map(row => {
    const divisor = row.reduce((common, value) => greatestCommonDivisor(common, value), 0);
    return row.map(value => value / divisor) as Equation;
  }) as [Equation, Equation];
  const equations = normalized.map(row => equationText(row).replaceAll(" ", ""));
  const prepared = story.writtenRows ? [`Rearrange: ${equationText(normalized[0])}; ${equationText(normalized[1])}.`] : [];
  const inputs = story.writtenRows ? equations : story.rows.map(row => equationText(row).replaceAll(" ", ""));
  return [...prepared, ...workedLinearSystemSteps({ equations: inputs }).slice(0, -1).map(step => step.text)];
}

function storySteps(question: Question, worked: boolean) {
  const story = parse(question.prompt)!;
  const [x, y] = valuesOf(story)!;
  const [a, b] = story.names;
  let definition = `Let x count ${a} and y count ${b}.`;
  let result = `There are ${x} ${a} and ${y} ${b}.`;
  if (story.countsInContainers) {
    definition = `Let x count items in the ${a} and y count items in the ${b}.`;
    result = `There were ${x} items in the ${a} and ${y} in the ${b} at first.`;
  } else if (story.perItem) {
    definition = `Let x and y be grams per item for ${a} and ${b}, respectively.`;
    result = `The weights per item are ${x} g for ${a} and ${y} g for ${b}.`;
  } else if (story.grams) {
    definition = `Let x and y be the weights in grams of the ${a} and all the ${b}.`;
    result = `The weights are ${x} g for the ${a} and ${y} g for all the ${b}.`;
  }
  const [first, second] = story.writtenRows ?? [
    equationText(story.rows[0]),
    story.percent ? `${story.rows[1][0]}% of x + ${story.rows[1][1]}% of y = ${story.rows[1][2] / 100}` : equationText(story.rows[1]),
  ];
  return (worked ? [
    definition,
    `(1) ${first}; (2) ${second}`,
    ...storyWork(story, x, y),
    result,
  ] : ["Let x be the first quantity and y the second.", first, second, `x = ${x}, y = ${y}`, answerLine(answer(question))]).map(text => ({ text, marks: [] }));
}

export const wordTwoEquations: Shape<Limits, Question> = {
  id: "word.two-equations",
  version: 2,
  answerKind: "quantity",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "prompts");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.prompts) ||
        raw.prompts.length < 1 || raw.prompts.length > 100) {
      return { ok: false, problem: "prompts must list 1 to 100 two-equation stories" };
    }
    const prompts = new Set<string>();
    for (const prompt of raw.prompts) {
      const story = typeof prompt === "string" && parse(prompt);
      if (!story || !valuesOf(story) || prompts.has(prompt)) {
        return { ok: false, problem: "prompts must give distinct two-quantity stories with one whole-number solution for each quantity" };
      }
      prompts.add(prompt);
    }
    return { ok: true, limits: { prompts: [...prompts] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ prompts }) => prompts.map(prompt => ({ prompt })),
    item: question => ({ question, answer: answer(question) }),
    width: ({ prompt }) => prompt.length,
    difficulty: ({ prompt }) => Math.abs(parse(prompt)!.rows[1][2]),
  }),
  forms: ({ prompts }) => fieldForms(prompts.map(prompt => ({ question: { prompt }, answer: answer({ prompt }) })), face),
  answer,
  face,
  solveAgain,
  steps: question => storySteps(question, false),
  workedSteps: question => storySteps(question, true),
};
