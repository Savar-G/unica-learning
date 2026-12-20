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
  markerDistance?: number;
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
  if (!isRecord(raw) || Object.keys(raw).length !== (raw.markerDistance === undefined ? 5 : 6)) return null;
  const { route, firstSpeed, secondSpeed, hours, distance, markerDistance } = raw;
  if (typeof route !== "string" || route.length > 28 || !routeName.test(route) ||
      !speed(firstSpeed) || !speed(secondSpeed) || firstSpeed >= secondSpeed ||
      !halfUnits(hours, 8) || !halfUnits(distance, 280) ||
      (markerDistance !== undefined && (!halfUnits(markerDistance, distance) || markerDistance >= distance))) return null;
  return { route, firstSpeed, secondSpeed, hours, distance, ...(typeof markerDistance === "number" && { markerDistance }) };
}

const names = ["x", "y"];
const key = (halfHours: readonly number[]): Answer => ({
  parts: halfHours.map((n, i) => ({ name: names[i], kind: "fraction", value: simplestText(fraction(n, 2)) })),
});
const answer = (journey: Journey) => key(durations(journey)!);
const captions = ["x: Hours at first speed", "y: Hours at second speed"];

function face(journey: Journey): FieldsFace {
  const { route, firstSpeed, secondSpeed, hours, distance, markerDistance } = journey;
  const prompt = markerDistance
    ? `On the ${route}, a traveller walks at ${firstSpeed} km/h then cycles at ${secondSpeed} km/h. In ${hours} hours they go from marker 0 to ${distance - markerDistance} km past the ${markerDistance} km marker. How long at each speed?`
    : `On the ${route}, a traveller goes at ${firstSpeed} km/h for the first part and ${secondSpeed} km/h for the second. They travel ${distance} km in ${hours} hours. How long do they spend at each speed?`;
  return { kind: "fields", prompt, rows: captions.map((label, i) => ({ label, blank: names[i] })) };
}

const printedJourney = /^On the ([a-z ]+), a traveller goes at ([1-9]\d?) km\/h for the first part and ([1-9]\d?) km\/h for the second\. They travel (\d+(?:\.5)?) km in (\d+(?:\.5)?) hours\. How long do they spend at each speed\?$/;
const printedOrigin = /^On the ([a-z ]+), a traveller walks at ([1-9]\d?) km\/h then cycles at ([1-9]\d?) km\/h\. In (\d+(?:\.5)?) hours they go from marker 0 to (\d+(?:\.5)?) km past the (\d+(?:\.5)?) km marker\. How long at each speed\?$/;
const printedMarker = /^On the ([a-z ]+), a traveller walks at ([1-9]\d?) km\/h then cycles at ([1-9]\d?) km\/h\. They pass the (\d+(?:\.5)?) km marker and go (\d+(?:\.5)?) km farther\. The trip takes (\d+(?:\.5)?) hours\. How long do they spend at each speed\?$/;

function solveAgain([prompt = "", ...labels]: readonly string[]) {
  const explicit = printedOrigin.exec(prompt);
  if (explicit) [explicit[4], explicit[5], explicit[6]] = [explicit[6], explicit[5], explicit[4]];
  const marker = explicit ?? printedMarker.exec(prompt);
  const match = marker ?? printedJourney.exec(prompt);
  if (!match) return null;
  const [, route, firstSpeed, secondSpeed, length, afterOrHours, totalHours] = match;
  const distance = Number(length) + (marker ? Number(afterOrHours) : 0);
  const question = asJourney({ route, firstSpeed: Number(firstSpeed), secondSpeed: Number(secondSpeed),
    hours: Number(totalHours ?? afterOrHours), distance, ...(marker && { markerDistance: Number(length) }) });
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
  version: 2,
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
  workedSteps(journey) {
    const [x, y] = answer(journey).parts;
    const { firstSpeed, secondSpeed, hours, distance, markerDistance } = journey;
    return [
      "Let x be the hours at the first speed and y the hours at the second.",
      ...(markerDistance === undefined ? [] : [`Distance: ${markerDistance} + ${distance - markerDistance} = ${distance} km.`]),
      `(1) x + y = ${hours}; (2) ${firstSpeed}x + ${secondSpeed}y = ${distance}`,
      `Subtract ${firstSpeed} times (1) from (2): ${secondSpeed - firstSpeed}y = ${distance - firstSpeed * hours}, so y = ${y.value}.`,
      `Use (1): x = ${hours} - ${y.value} = ${x.value}.`,
      `They spend ${x.value} h at the first speed and ${y.value} h at the second.`,
    ].map(text => ({ text, marks: [] }));
  },
  steps(journey) {
    const result = answer(journey);
    const [x, y] = result.parts;
    const at = journey.markerDistance;
    return [...(at === undefined ? [] : [`${at} + ${journey.distance - at} = ${journey.distance}`]),
      `x + y = ${journey.hours}`, `${journey.firstSpeed}x + ${journey.secondSpeed}y = ${journey.distance}`,
      `x = ${x.value}, y = ${y.value}`, answerLine(result)].map(text => ({ text, marks: [] }));
  },
};
