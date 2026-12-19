import { mathToken, notationToken, wordToken, type Notation, type StoryFace } from "../contract";
import { monomialNotation, readMonomial } from "./monomial";
import { polynomialQuotient } from "./polynomial-quotient";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Story {
  form: "rectangle" | "sharing";
  object: string;
  total: string;
  divisor: string;
}
interface Limits { stories: Story[] }

const objectName = /^[a-z]+(?: [a-z]+){0,2}$/;
const dimension = /^(?:[2-9])?x$/;
const totalExpression = /^(?:(?:[1-9][0-9]?)?x\^3\+)?(?:[1-9][0-9]?)?x\^2\+(?:[1-9][0-9]?)?x$/;
const quotientOf = ({ total, divisor }: Story) => ({ quotient: `(${total})/(${divisor})` });
const identity = ({ total, divisor }: Story) => [total, divisor];
function totalToken(total: string) {
  const terms = total.split("+").flatMap((term, i): Notation[] => [
    ...(i > 0 ? [{ kind: "sign" as const, sign: "+" as const }] : []),
    monomialNotation(readMonomial(term)!),
  ]);
  return notationToken({ kind: "row", items: terms });
}

function readStory(raw: unknown): Story | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 4) return null;
  const { form, object, total, divisor } = raw;
  if ((form !== "rectangle" && form !== "sharing") || typeof object !== "string" ||
      object.length > 24 || !objectName.test(object) || typeof total !== "string" || !totalExpression.test(total) ||
      typeof divisor !== "string" || !dimension.test(divisor)) return null;
  const story = { form, object, total, divisor } satisfies Story;
  const { quotient } = quotientOf(story);
  if (!polynomialQuotient.readLimits({ quotients: [quotient] }).ok) return null;
  if (form === "sharing" && polynomialQuotient.answer({ quotient }).parts[0].value.includes("/")) return null;
  return story;
}

function face({ form, object, total, divisor }: Story): StoryFace {
  const prompt = form === "rectangle"
    ? `A rectangular ${object} has area ${total} square centimetres and length ${divisor} cm. Write its width in centimetres as a simplified expression.`
    : `Share ${total} ${object} equally among ${divisor} boxes. Write the number in each box as a simplified expression.`;
  return { kind: "story", tokens: prompt.split(" ").map(word => word === total ? totalToken(total) : word === divisor ? mathToken(word) : wordToken(word)), blank: "answer" };
}

const rectangle = /^A rectangular ([a-z ]+) has area ([0-9x^+ ]+) square centimetres and length ([2-9]?x) cm\. Write its width in centimetres as a simplified expression\.□$/;
const sharing = /^Share ([0-9x^+ ]+) ([a-z ]+) equally among ([2-9]?x) boxes\. Write the number in each box as a simplified expression\.□$/;
const fromPrint = (total: string) => /\d +\d/.test(total) ? "" : total.replaceAll(" ", "");

function solveAgain([row = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  const area = rectangle.exec(row);
  const equal = sharing.exec(row);
  const question = area ? readStory({ form: "rectangle", object: area[1], total: fromPrint(area[2]), divisor: area[3] }) :
    equal ? readStory({ form: "sharing", object: equal[2], total: fromPrint(equal[1]), divisor: equal[3] }) : null;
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
      return { ok: false, problem: "stories must list 1 to 100 rectangle or sharing problems" };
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
};
