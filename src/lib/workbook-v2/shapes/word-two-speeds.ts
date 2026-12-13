import { answerLine, type Answer, type FieldsFace } from "../contract";
import { fraction, simplestText } from "./fraction";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Journey {
  route: string;
  firstSpeed: number;
  secondSpeed: number;
  hours: number;
  distance: number;
}
interface Limits { journeys: Journey[] }

const routeName = /^[a-z]+(?: [a-z]+){0,3}$/;
const speed = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= 35;
const halfUnits = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isInteger(2 * n) && n >= 0.5 && n <= max;

function durations({ firstSpeed, secondSpeed, hours, distance }: Journey): [number, number] | null {
  const totalHalves = 2 * hours;
  const first = (2 * distance - secondSpeed * totalHalves) / (firstSpeed - secondSpeed);
  return Number.isInteger(first) && first > 0 && first < totalHalves ? [first, totalHalves - first] : null;
}

function asJourney(raw: unknown): Journey | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 5) return null;
  const { route, firstSpeed, secondSpeed, hours, distance } = raw;
  if (typeof route !== "string" || route.length > 28 || !routeName.test(route) ||
      !speed(firstSpeed) || !speed(secondSpeed) || firstSpeed >= secondSpeed ||
      !halfUnits(hours, 8) || !halfUnits(distance, 280)) return null;
  return { route, firstSpeed, secondSpeed, hours, distance };
}

const names = ["x", "y"];
const key = (halfHours: readonly number[]): Answer => ({
  parts: halfHours.map((n, i) => ({ name: names[i], kind: "fraction", value: simplestText(fraction(n, 2)) })),
});
const answer = (journey: Journey) => key(durations(journey)!);
const captions = ["x: Hours at first speed", "y: Hours at second speed"];

function face(journey: Journey): FieldsFace {
  const { route, firstSpeed, secondSpeed, hours, distance } = journey;
  const prompt = `On the ${route}, a traveller goes at ${firstSpeed} km/h for the first part and ${secondSpeed} km/h for the second. They travel ${distance} km in ${hours} hours. How long do they spend at each speed?`;
  return { kind: "fields", prompt, rows: captions.map((label, i) => ({ label, blank: names[i] })) };
}

const printedJourney = /^On the ([a-z ]+), a traveller goes at ([1-9]\d?) km\/h for the first part and ([1-9]\d?) km\/h for the second\. They travel (\d+(?:\.5)?) km in (\d+(?:\.5)?) hours\. How long do they spend at each speed\?$/;

/** Recover the totals from the story and check each possible half-hour split by substitution. */
function solveAgain([prompt = "", ...labels]: readonly string[]) {
  const match = printedJourney.exec(prompt);
  if (!match) return null;
  const [, route, firstSpeed, secondSpeed, distance, hours] = match;
  const question = asJourney({ route, firstSpeed: Number(firstSpeed), secondSpeed: Number(secondSpeed),
    hours: Number(hours), distance: Number(distance) });
  if (!question || labels.length !== 2 || captions.some((label, i) => labels[i] !== label + "□")) return null;
  for (let first = 1; first < 2 * question.hours; first++) {
    const second = 2 * question.hours - first;
    if (first * question.firstSpeed + second * question.secondSpeed === 2 * question.distance) {
      return { question, answer: key([first, second]) };
    }
  }
  return null;
}

export const wordTwoSpeeds: Shape<Limits, Journey> = {
  id: "word.two-speeds",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "journeys must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "journeys");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.journeys) || raw.journeys.length < 1 || raw.journeys.length > 100) {
      return { ok: false, problem: "journeys must list 1 to 100 two-speed trips" };
    }
    const journeys: Journey[] = [];
    const used = new Set<string>();
    for (const rawJourney of raw.journeys) {
      const journey = asJourney(rawJourney);
      if (!journey || !durations(journey)) return { ok: false, problem: "journeys need distinct speeds and a positive half-hour multiple at each speed" };
      const { firstSpeed, secondSpeed, hours, distance } = journey;
      const profile = [firstSpeed, secondSpeed, hours, distance].join("/");
      if (used.has(profile)) return { ok: false, problem: "journeys must use distinct speed and total combinations" };
      used.add(profile);
      journeys.push(journey);
    }
    return { ok: true, limits: { journeys } };
  },
  ...smallSpace<Limits, Journey>({
    list: ({ journeys }) => journeys,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: ({ firstSpeed, secondSpeed, hours }) => firstSpeed + secondSpeed + hours,
    width: question => face(question).prompt.length,
  }),
  // The longest story and the widest split can be two different trips, so both are a form: a template must hold each.
  forms({ journeys }) {
    const widest = (size: (journey: Journey) => number) => journeys.reduce((most, j) => (size(j) > size(most) ? j : most));
    const story = widest(journey => face(journey).prompt.length);
    const split = widest(journey => Math.max(...answer(journey).parts.map(part => part.value.length)));
    return [...new Set([story, split])].map(journey => ({ question: { ...journey }, answer: answer(journey) }));
  },
  identity: ({ firstSpeed, secondSpeed, hours, distance }) => [firstSpeed, secondSpeed, hours, distance],
  answer,
  face,
  solveAgain,
  steps(journey) {
    const result = answer(journey);
    const [x, y] = result.parts;
    return [`x + y = ${journey.hours}`, `${journey.firstSpeed}x + ${journey.secondSpeed}y = ${journey.distance}`,
      `x = ${x.value}, y = ${y.value}`, answerLine(result)].map(text => ({ text, marks: [] }));
  },
};
