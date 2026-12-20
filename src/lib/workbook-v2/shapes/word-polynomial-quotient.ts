import { mathToken, notationToken, wordToken, type Notation, type StoryFace } from "../contract";
import { monomialNotation, readMonomial } from "./monomial";
import { polynomialQuotient } from "./polynomial-quotient";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const forms = ["rectangle", "rectangle-length", "sharing", "packing", "strip-width"] as const;
type Form = (typeof forms)[number];

interface Story {
  form: Form;
  object: string;
  total: string;
  divisor: string;
  strips?: number;
  method?: "factor";
}
interface Limits { stories: Story[] }

const objectName = /^[a-z]+(?: [a-z]+){0,2}$/;
const dimension = /^(?:[2-9])?x$/;
const totalExpression = /^(?:(?:[1-9][0-9]?)?x\^3\+)?(?:[1-9][0-9]?)?x\^2\+(?:[1-9][0-9]?)?x$/;
const fullDivisor = ({ strips, divisor }: Story) => strips ? `${strips * Number(divisor.slice(0, -1) || 1)}x` : divisor;
const quotientOf = (story: Story) => ({ quotient: `(${story.total})/(${fullDivisor(story)})` });
const identity = (story: Story) => [story.total, fullDivisor(story)];
function totalToken(total: string) {
  const terms = total.split("+").flatMap((term, i): Notation[] => [
    ...(i > 0 ? [{ kind: "sign" as const, sign: "+" as const }] : []),
    monomialNotation(readMonomial(term)!),
  ]);
  return notationToken({ kind: "row", items: terms });
}

function readStory(raw: unknown): Story | null {
  if (!isRecord(raw)) return null;
  const { object, total, divisor, strips, method } = raw;
  const form = forms.find(value => value === raw.form);
  if (!form || typeof object !== "string" ||
      object.length > 24 || !objectName.test(object) || typeof total !== "string" || !totalExpression.test(total) ||
      typeof divisor !== "string" || !dimension.test(divisor) || Object.keys(raw).length !== (form === "strip-width" ? 5 : 4) + Number(method !== undefined) ||
      (method !== undefined && (method !== "factor" || form !== "rectangle")) ||
      (form === "strip-width" ? typeof strips !== "number" || !Number.isInteger(strips) || strips < 2 || strips > 9 : strips !== undefined)) return null;
  const story = { form, object, total, divisor, ...(typeof strips === "number" && { strips }), ...(method === "factor" && { method }) } satisfies Story;
  const { quotient } = quotientOf(story);
  if (!polynomialQuotient.readLimits({ quotients: [quotient] }).ok) return null;
  if ((form === "sharing" || form === "packing" || form === "strip-width") &&
      polynomialQuotient.answer({ quotient }).parts[0].value.includes("/")) return null;
  return story;
}

function face({ form, object, total, divisor, strips }: Story): StoryFace {
  const prompts: Record<Form, () => string> = {
    rectangle: () => `A rectangular ${object} has area ${total} square centimetres and length ${divisor} cm. Write its width in centimetres as a simplified expression.`,
    "rectangle-length": () => `A rectangular ${object} is ${divisor} cm wide. Its area is ${total} square centimetres. Write its length in centimetres as a simplified expression.`,
    sharing: () => `Share ${total} ${object} equally among ${divisor} boxes. Write the number in each box as a simplified expression.`,
    packing: () => `Pack ${total} ${object} into boxes with ${divisor} in each box. Write the number of boxes as a simplified expression.`,
    "strip-width": () => `A rectangular ${object} is ${divisor} cm long and has area ${total} square centimetres. It is made of ${strips} identical strips side by side. Each runs the full length. Write the width of one strip in centimetres as a simplified expression.`,
  };
  const prompt = prompts[form]();
  return { kind: "story", tokens: prompt.split(" ").map(word => word === total ? totalToken(total) : word === divisor ? mathToken(word) : wordToken(word)), blank: "answer" };
}

const rectangle = /^A rectangular ([a-z ]+) has area ([0-9x^+ ]+) square centimetres and length ([2-9]?x) cm\. Write its width in centimetres as a simplified expression\.□$/;
const rectangleLength = /^A rectangular ([a-z ]+) is ([2-9]?x) cm wide\. Its area is ([0-9x^+ ]+) square centimetres\. Write its length in centimetres as a simplified expression\.□$/;
const packing = /^Pack ([0-9x^+ ]+) ([a-z ]+) into boxes with ([2-9]?x) in each box\. Write the number of boxes as a simplified expression\.□$/;
const sharing = /^Share ([0-9x^+ ]+) ([a-z ]+) equally among ([2-9]?x) boxes\. Write the number in each box as a simplified expression\.□$/;
const stripWidth = /^A rectangular ([a-z ]+) is ([2-9]?x) cm long and has area ([0-9x^+ ]+) square centimetres\. It is made of ([2-9]) identical strips side by side\. Each runs the full length\. Write the width of one strip in centimetres as a simplified expression\.□$/;
const fromPrint = (total: string) => /\d +\d/.test(total) ? "" : total.replaceAll(" ", "");

function solveAgain([row = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  const byLength = rectangle.exec(row);
  const byWidth = rectangleLength.exec(row);
  const byBoxCount = sharing.exec(row);
  const byItemsPerBox = packing.exec(row);
  const byStrip = stripWidth.exec(row);
  const question = byLength ? readStory({ form: "rectangle", object: byLength[1], total: fromPrint(byLength[2]), divisor: byLength[3] })
    : byWidth ? readStory({ form: "rectangle-length", object: byWidth[1], total: fromPrint(byWidth[3]), divisor: byWidth[2] })
    : byBoxCount ? readStory({ form: "sharing", object: byBoxCount[2], total: fromPrint(byBoxCount[1]), divisor: byBoxCount[3] })
    : byItemsPerBox ? readStory({ form: "packing", object: byItemsPerBox[2], total: fromPrint(byItemsPerBox[1]), divisor: byItemsPerBox[3] })
    : byStrip ? readStory({ form: "strip-width", object: byStrip[1], total: fromPrint(byStrip[3]), divisor: byStrip[2], strips: Number(byStrip[4]) })
    : null;
  if (!question) return null;
  const read = polynomialQuotient.solveAgain([`${quotientOf(question).quotient}=□`]);
  return read ? { question, answer: read.answer } : null;
}

export const wordPolynomialQuotient: Shape<Limits, Story> = {
  id: "word.polynomial-quotient",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "stories");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.stories) || raw.stories.length < 1 || raw.stories.length > 100) {
      return { ok: false, problem: "stories must list 1 to 100 rectangle, sharing or packing problems" };
    }
    const stories: Story[] = [];
    const seen = new Set<string>();
    for (const entry of raw.stories) {
      const story = readStory(entry);
      const signature = story && identity(story).join("/");
      if (!story || !signature || seen.has(signature)) {
        return { ok: false, problem: "stories must have distinct positive polynomials divided by a monomial; equal shares must be whole" };
      }
      seen.add(signature);
      stories.push(story);
    }
    return { ok: true, limits: { stories } };
  },
  ...smallSpace<Limits, Story>({
    list: ({ stories }) => stories,
    item: question => ({ question: { ...question }, answer: polynomialQuotient.answer(quotientOf(question)) }),
    difficulty: ({ total }) => total.includes("^3") ? 2 : 1,
    width: question => polynomialQuotient.answer(quotientOf(question)).parts[0].value.length,
  }),
  identity,
  answer: question => polynomialQuotient.answer(quotientOf(question)),
  face,
  solveAgain,
  steps: question => polynomialQuotient.steps(quotientOf(question)),
  workedSteps(question) {
    const divided = polynomialQuotient.steps(quotientOf(question));
    const width = polynomialQuotient.answer(quotientOf(question)).parts[0].value;
    if (question.method === "factor") {
      return [`Factor the area: ${question.total} = ${question.divisor}(${width}).`,
        `The length is ${question.divisor} cm, so the width is ${width} cm.`].map(text => ({ text, marks: [] }));
    }
    if (question.form === "rectangle" || question.form === "rectangle-length") {
      const dimension = question.form === "rectangle" ? "width" : "length";
      return [...divided.slice(0, -1), { text: `The ${dimension} is ${width} cm.`, marks: [] }];
    }
    return divided;
  },
};
