import { equivalent, operationText, valueText, type OperationPackage, type Place, type WorkedStep } from "@/lib/question-package";
import { placeIndex, withCommas, WHOLE_PLACES } from "@/lib/question-package-place-value";
import type { Command, Place as BoardPlace } from "@/lib/board";
import type { LineId, LineOffer, PackageLines, Slots } from "./lines";
import { valuesIn } from "./numbers";
import { PARTS_BAND_KEYS, PARTS_CHART_KEYS, PARTS_CIRCLE_KEYS, PARTS_WHY_KEYS, PLACE_PARTS_TEMPLATES } from "./place-value-parts-templates";
import { placePartsBoardOffers, placePartsLines } from "./place-value-parts-lines";
import { isPartsOperation, type PartsOperation } from "@/lib/question-package-place-parts";

export const PLACE_VALUE_TEMPLATES = {
  "chart.open": [
    "I drew a place-value chart for {number}.", "Here is a chart of the places in {number}.", "Let's put {number} in a place-value chart.",
    "Let's think about the places in {number}.", "Every digit of {number} has its own place.",
  ],
  "chart.open.blank": [
    "I drew the places of {number} on a chart.", "Here are the places of {number}. The digits are on your page.",
    "This chart shows the places of {number}.", "Let's think about the places in {number}.", "Every digit of {number} has its own place.",
  ],
  "invite.place": [
    "Which digit is in the {place} place? It is the {ordinal} place from the right.",
    "Count the places from the right. Which digit of {number} is in the {place} place?",
    "The {place} place is the {ordinal} from the right. Tell me the digit there.",
    "Start at the ones and count left to the {place} place. Which digit is there?",
    "Look at {number}. Which digit is in the {place} place, the {ordinal} from the right?",
  ],
  "point.place": [
    "Count the places from the right: {count}.", "Start at the ones and count to the left: {count}.",
    "The {place} place is the {ordinal} place from the right: {count}.", "Let's name the places from the right: {count}.",
    "Places go from right to left: {count}.",
  ],
  "point.place.band": [
    "I coloured the {place} place. Count from the right: {count}.", "The coloured column is the {place} place: {count}.",
    "Count the places from the right: {count}.", "Start at the ones and count to the left: {count}.",
    "The {place} place is the {ordinal} place from the right.",
  ],
  "operation.place": [
    "I coloured the {place} place, the {ordinal} from the right. Which digit of {number} goes there?",
    "The coloured column is the {place} place, the {ordinal} from the right. Which digit of {number} is there?",
    "Look at the coloured column, the {ordinal} from the right. What digit is there in {number}?",
    "In {number}, the {place} place is the {ordinal} digit from the right. Which digit is it?",
    "Count to the {ordinal} digit from the right in {number}. Which digit is it?",
  ],
  "operation.place.circle": [
    "I circled the digit in the {place} place, the {ordinal} from the right. What is it?",
    "Look at the circled digit, the {ordinal} from the right. Which digit is it?",
    "The circled digit is in the {place} place, the {ordinal} from the right. Which digit is it?",
    "Count to the {ordinal} place from the right. Say just the digit there.",
    "Which single digit sits in the {place} place, the {ordinal} from the right?",
  ],
  "show.digit": ["{show}", "Here it is. {show}", "Let me show you. {show}", "Like this. {show}", "I'll do this part. {show}"],
  "where.place": [
    "The {place} place is the {ordinal} place from the right.", "Start at the ones on the right. The {place} place is the {ordinal} place.",
    "The places go {count}. The {place} place is the {ordinal} from the right.", "Count from the right: {count}. That last place is the {place} place.",
    "Each place sits to the left of the place before it. The {place} place is the {ordinal} from the right.",
  ],
  "right.digit": [
    "Yes! The {place} digit is {digit}.", "That's right: {digit} is in the {place} place.", "You got it, the {place} digit is {digit}.",
    "Yes, {digit} is the {place} digit.", "Exactly! {digit} is in the {place} place.",
  ],
  "right.digit.zero": [
    "Yes! The {place} digit is 0. A zero holds the place.", "That's right. There are 0 {place}. The zero keeps the place.",
    "Yes, it's 0. A zero means there are no {place}.", "Good. The {place} place has 0, and the zero holds the place.",
    "You got it. 0 {place}. The zero holds the place.",
  ],
  "notyet.place": [
    "Not quite. Let's look at the {place} place again.", "Not yet. Let's check the {place} place together.", "Hmm, not yet. Let's try the {place} place again.",
    "That's not it yet. Let's look at the {place} place once more.", "Not yet. Let's go back to the {place} place.",
  ],
  "fix.digit": [
    "That is the value. The question asks for the digit. Which digit is in the {place} place?",
    "Careful, that is a value. We only need the digit in the {place} place.", "That is bigger than a digit. Which single digit is in the {place} place?",
    "We want just the digit, not its value. What digit is in the {place} place?", "Say only the digit, not its value. Which digit is in the {place} place?",
  ],
  "fix.value": [
    "That is the digit. Now we want its value. What is {digit} {place} worth?", "That is the digit. Next, its value in the {place} place. What is it?",
    "The digit is {digit}. The question asks for the value of that digit. What is it?", "That is the digit. Its value depends on its place. What is the value of that {digit}?",
    "Now say the value, not just the digit. What is the value of the {digit} in the {place} place?",
  ],
  "invite.value": [
    "So the digit is {digit}. Each {unit} is {perOne}. What is its value?", "Now the value. Each {unit} is worth {perOne}. What is that {digit} worth?",
    "That {digit} is in the {place} place, and each {unit} is {perOne}. What is its value?",
    "Each {unit} is {perOne}. What is the value of the {digit} in the {place} place?",
    "The digit is {digit}. Each {unit} is worth {perOne}. How much is it worth?",
  ],
  "invite.value.one": [
    "So the digit is 1. Its value is what the {place} place is worth. What is it?",
    "A 1 in the {place} place is worth what that place is worth. What is its value?",
    "That 1 is in the {place} place. Its value depends on the place. What is it?",
    "The value of a digit depends on its place. What is the 1 in the {place} place worth?",
    "The digit is 1, in the {place} place. How much is the {place} place worth?",
  ],
  "invite.value.zero": [
    "A digit's value depends on its place. What is that digit worth in the {place} place?",
    "The place tells what a digit is worth. What is the value of that digit in the {place} place?",
    "Think about how many {place} that digit shows. What is its value?",
    "A digit's value comes from its place. How much is that digit worth in the {place} place?",
    "That digit says how many {place} there are. So what is its value?",
  ],
  "why.value": [
    "Each {unit} is worth {perOne}. So {digit} {place} is {digit} × {perOne}.", "The {place} place counts in {perOne}s. The {digit} tells how many of them.",
    "A digit's value is the digit times its place. Here that is {digit} × {perOne}.", "The place tells what each is worth: {perOne}. The {digit} says how many.",
    "We multiply because there are {digit} {place}, and each is {perOne}.",
  ],
  "why.value.one": [
    "A 1 in a place is worth just that place.", "The digit says how many of the place there are. Here there is just 1.",
    "Each place has its own value. The 1 takes the value of its place.", "The value of a digit depends on its place. A 1 is worth exactly its place.",
    "The digit tells how many. With a 1, you count that place just once.",
  ],
  "why.value.zero": [
    "That digit says there are none of the {place}.", "The digit tells how many {place} there are.",
    "A digit's value is the digit times its place.", "Each place has a value. The digit says how many of it there are.",
    "The digit holds the place even when there are none of it.",
  ],
  "point.times": [
    "Each {unit} is worth {perOne}. We have {digit} {place}.", "The {place} place counts in {perOne}s. There are {digit} of them.",
    "Think of {digit} {place}. Each is worth {perOne}.", "We have {digit} {place}, and each is {perOne}.",
    "The {digit} in the {place} place means {digit} {place}. Each is {perOne}.",
  ],
  "point.times.one": [
    "The digit is 1. So its value is what the {place} place is worth.", "A 1 in the {place} place is worth just what that place is worth.",
    "With a 1 there, the value is the {place} place's own value.", "Think about what the {place} place is worth. The 1 is worth that much.",
    "There is a 1 in the {place} place. How much is that place worth?",
  ],
  "point.times.zero": [
    "That digit means there are no {place}.", "How many {place} does that digit show?",
    "That digit says how many {place} there are.", "Think about how many {place} there are.", "That digit holds the place. How much is it worth?",
  ],
  "operation.times": [
    "What is {digit} × {perOne}?", "Multiply {digit} × {perOne}. What do you get?", "Let's multiply {digit} × {perOne}.",
    "What do you get for {digit} × {perOne}?", "Can you work out {digit} × {perOne}?",
  ],
  "operation.times.one": [
    "How do you write the {place} place as a number?", "What number does the {place} place stand for?",
    "Write the {place} place as a number. What is it?", "Say the {place} place as a number.", "What number is the {place} place worth?",
  ],
  "operation.times.zero": [
    "How much are no {place} worth?", "What is that digit worth in the {place} place?", "So what is the value of that digit?",
    "What value does that digit have?", "If there are no {place}, how much are they worth?",
  ],
  "example.digit": [
    "Look at {number}. Count from the right: {count}. The {place} digit is {digit}.", "In {number}, count {count}. The digit in the {place} place is {digit}.",
    "Here is how. {number}: {count}. So the {place} digit is {digit}.", "Count the places of {number}: {count}. {digit} is in the {place} place.",
    "In {number}, the {place} place is the {ordinal} from the right. Its digit is {digit}.",
  ],
  "example.value": [
    "So {digit} {place} is {answer}: {digit} × {perOne} = {answer}.", "Each {unit} is {perOne}, so {digit} × {perOne} = {answer}.",
    "The value of that {digit} is {answer}, because {digit} × {perOne} = {answer}.", "{digit} {place} makes {answer}: {digit} × {perOne} = {answer}.",
    "So its value is {answer}. {digit} × {perOne} = {answer}.",
  ],
  "answer.digit": [
    "Yes! The digit in the {place} place of {number} is {answer}.", "That's right. {answer} is in the {place} place.",
    "You got it! The {place} digit is {answer}.", "Yes, {answer}. That's the digit in the {place} place.", "Exactly! {number} has {answer} in the {place} place.",
  ],
  "answer.digit.zero": [
    "Yes! The {place} digit of {number} is 0. A zero holds the place.", "That's right. The {place} digit of {number} is 0.",
    "You got it! The {place} digit is 0. The zero keeps the place.", "Yes, 0. A zero means there are no {place}.",
    "Exactly! {number} has 0 in the {place} place.",
  ],
  "answer.value": [
    "Yes! {digit} {place} is {answer}.", "That's right. The value of that {digit} is {answer}.", "You got it! {digit} × {perOne} = {answer}.",
    "Yes, {answer}. {digit} {place} is worth {answer}.", "Exactly! The {digit} in the {place} place has a value of {answer}.",
  ],
  "answer.value.zero": [
    "Yes! A zero in the {place} place is worth 0.", "That's right. 0 {place} is worth 0.", "You got it! The value is 0. A zero holds the place.",
    "Yes, 0. There are no {place}, so the value is 0.", "Exactly! That zero has a value of 0.",
  ],
  "close.later": [
    "This question is hard, and it is fine to stop now. You can try {example} on paper.",
    "This question is a hard puzzle. It's okay to stop here. Ask a grown-up to try it with you.",
    "That was a hard question, and stopping is fine. Try {example} on paper later.",
    "This question is tricky, and it's fine to stop. A grown-up can help you try it again.",
    "It's okay to stop. This question is hard. You can practise {example} on paper.",
  ],
  ...PLACE_PARTS_TEMPLATES,
} as const satisfies Record<string, readonly string[]>;
export type PlaceValueTemplateKey = keyof typeof PLACE_VALUE_TEMPLATES;

type Vars = Record<string, string | number>;
const fill = (template: string, vars: Vars) => template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name]));
const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const offer = (line: LineId, key: PlaceValueTemplateKey, vars: Vars, extra: Omit<LineOffer, "line" | "texts" | "key"> = { slots: {} }): LineOffer => ({
  line, ...extra, key, texts: PLACE_VALUE_TEMPLATES[key].map((t) => sentence(fill(t, vars))),
});

const UNIT: Record<string, string> = {
  ones: "one", tens: "ten", hundreds: "hundred", thousands: "thousand", "ten thousands": "ten thousand", "hundred thousands": "hundred thousand", millions: "million",
};
const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh"];
const countTo = (k: number) => WHOLE_PLACES.slice(0, k + 1).join(", ");

type PlaceOperation = Extract<OperationPackage["operation"], { kind: "place-value" }>;
export const isPlaceValue = (pkg: OperationPackage | null): pkg is OperationPackage & { operation: PlaceOperation } => pkg?.operation.kind === "place-value";

function factsOf(op: PlaceOperation) {
  const n = op.operands[0];
  const k = placeIndex(op.place);
  const digit = Math.floor(n / 10 ** k) % 10;
  const perOne = 10 ** k;
  const answer = op.ask === "value" ? digit * perOne : digit;
  return {
    k, digit, answer,
    vars: { number: withCommas(n), place: op.place, unit: UNIT[op.place], perOne: withCommas(perOne), digit, count: countTo(k), ordinal: ORDINAL[k], answer: withCommas(answer) },
  };
}

export const BAND_KEYS: readonly string[] = ["operation.place", "point.place.band", ...PARTS_BAND_KEYS];
export const CIRCLE_KEYS: readonly string[] = ["operation.place.circle", "show.digit", ...PARTS_CIRCLE_KEYS];

export function placeValueLines(pkg: OperationPackage & { operation: PlaceOperation }, base: PackageLines): PackageLines {
  const op = pkg.operation;
  const f = factsOf(op);
  const value = op.ask === "value";
  const digitStep = pkg.steps.find((s) => s.kind === "read-digit");
  const ex = pkg.easierExample.operation as PlaceOperation;
  const e = factsOf(ex);
  const answer = pkg.answer.value;
  const safe = (offers: LineOffer[]): LineOffer[] => offers.map((o) => {
    const keep = o.texts.map((_, i) => i).filter((i) => !valuesIn(o.texts[i]).some((v) => equivalent(v, answer)));
    return { ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) };
  }).filter((o) => o.texts.length > 0);
  const open = offer("chart.open", value ? "chart.open" : "chart.open.blank", f.vars);
  const resultHelp = (): LineOffer[] => {
    const slots: Slots = { step: "result" };
    if (!value) {
      return [
        offer("step.invite", "invite.place", f.vars, { slots, level: 0 }),
        offer("step.point", "point.place", f.vars, { slots, level: 1 }),
        offer("step.why", "where.place", f.vars, { slots, level: 1 }),
        offer("step.operation", "operation.place", f.vars, { slots, level: 2 }),
        { ...open, slots, level: 0 },
      ];
    }
    const kind = f.digit === 0 ? "zero" : f.digit === 1 ? "one" : "many";
    return [
      offer("step.invite", kind === "zero" ? "invite.value.zero" : kind === "one" ? "invite.value.one" : "invite.value", f.vars, { slots, level: 0 }),
      offer("step.point", kind === "zero" ? "point.times.zero" : kind === "one" ? "point.times.one" : "point.times", f.vars, { slots, level: 1 }),
      offer("step.why", kind === "zero" ? "why.value.zero" : kind === "one" ? "why.value.one" : "why.value", f.vars, { slots, level: 1 }),
      offer("step.operation", kind === "zero" ? "operation.times.zero" : kind === "one" ? "operation.times.one" : "operation.times", f.vars,
        { slots, level: 2, ...(kind === "many" ? { board: `${f.digit} × ${f.vars.perOne}` } : {}) }),
    ];
  };
  const digitHelp = (step: WorkedStep): LineOffer[] => {
    const slots: Slots = { step: step.id };
    const zero = f.digit === 0;
    return [
      offer("step.invite", "invite.place", f.vars, { slots, level: 0 }),
      offer("step.point", zero ? "point.place" : "point.place.band", f.vars, { slots, level: 1 }),
      offer("step.why", "where.place", f.vars, { slots, level: 1 }),
      offer("step.operation", zero ? "operation.place" : "operation.place.circle", f.vars, { slots, level: 2 }),
      { ...(zero ? offer("chart.open", "chart.open.blank", f.vars) : open), slots, level: 0 },
      ...(f.digit === 0 ? [] : [offer("step.show", "show.digit", { show: `The digit in the ${op.place} place is ${f.digit}.` }, { slots, level: 3 })]),
    ];
  };
  const lines: PackageLines = {
    ...base,
    question: () => safe(base.question()),
    assess: () => safe(base.assess()),
    exampleIntro: () => safe(base.exampleIntro()),
    tryTarget: () => safe(base.tryTarget()),
    redirect: () => safe(base.redirect()),
    thinking: () => safe(base.thinking()),
    together: () => safe(base.together()),
    guess: () => safe(base.guess()),
    repair: () => safe(base.repair()),
    answerOnly: () => safe(base.answerOnly()),
    otherInput: () => safe(base.otherInput()),
    writeYours: () => safe(base.writeYours()),
    exampleStep: (id: string): LineOffer[] => {
      const step = pkg.easierExample.steps.find((s) => s.id === id);
      if (!step) return [];
      const slots = { step: id };
      if (step.kind === "read-digit" || (step.kind === "result" && ex.ask === "digit")) return [offer("example.step", "example.digit", e.vars, { slots })];
      return [offer("example.step", "example.value", e.vars, { slots, board: `${e.digit} × ${e.vars.perOne} = ${e.vars.answer}` })];
    },
    help: (id: string): LineOffer[] => (id === "result" ? resultHelp() : digitStep && id === digitStep.id ? digitHelp(digitStep) : []),
    regroupOut: () => [],
    rightStep: (id: string): LineOffer[] => (digitStep && id === digitStep.id
      ? [offer("check.right_step", f.digit === 0 ? "right.digit.zero" : "right.digit", f.vars, { slots: { step: id }, requires: { answer: "right", step: id } })]
      : []),
    notYet: (id: string): LineOffer[] => {
      if (digitStep && id === digitStep.id) return [offer("check.not_yet", "notyet.place", f.vars, { slots: { step: id }, requires: { answer: "wrong", step: id } })];
      if (id !== "result") return [];
      const said = value ? f.digit : f.digit * 10 ** f.k;
      const targeted = said !== f.answer
        ? [offer("check.not_yet", value ? "fix.value" : "fix.digit", f.vars, { slots: { step: "result", heard: valueText({ type: "number", value: said }) }, requires: { answer: "wrong", step: "result", heard: valueText({ type: "number", value: said }) } })]
        : [];
      return [...safe(base.notYet("result")), ...targeted];
    },
    explain: () => (digitStep ? safe(base.explain()) : []),
    answerRight: (): LineOffer[] => {
      const key = value ? (f.digit === 0 ? "answer.value.zero" : "answer.value") : f.digit === 0 ? "answer.digit.zero" : "answer.digit";
      return [offer("answer.right", key, f.vars, { slots: {}, ...(value ? { board: `${f.digit} × ${f.vars.perOne} = ${f.vars.answer}` } : {}) })];
    },
    answerGive: () => [],
    answerParts: () => [],
    closeUnsolved: () => safe([offer("close.together", "close.later", { example: operationText(ex) })]),
    stepIds: digitStep ? [digitStep.id] : [],
  };
  return isPartsOperation(op) ? placePartsLines(pkg as OperationPackage & { operation: PartsOperation }, lines, base, offer) : lines;
}

const CHART_KEYS: readonly string[] = ["chart.open", "chart.open.blank", ...PARTS_CHART_KEYS];
export const WHY_KEYS: readonly string[] = ["where.place", "why.value", "why.value.one", "why.value.zero", ...PARTS_WHY_KEYS];

export function placeAutoDraw(chosen: readonly LineOffer[], hasChart: boolean, requested: readonly string[]): string[] {
  const keys = chosen.map((o) => o.key as string);
  const band = keys.some((k) => BAND_KEYS.includes(k));
  const circle = keys.some((k) => CIRCLE_KEYS.includes(k));
  const chart = band || circle || keys.some((k) => CHART_KEYS.includes(k));
  const ids = [...(chart && !hasChart ? ["question.chart"] : []), ...(band ? ["question.band"] : []), ...(circle ? ["question.circle"] : [])];
  return ids.filter((id) => !requested.includes(id));
}

export interface PlaceBoardOffer {
  id: string;
  shows: string;
  commands: (place: BoardPlace) => Command[];
}

const chartPlace = (p: Place) => p.replace(" ", "_");

export function placeBoardOffers(input: {
  pkg: OperationPackage & { operation: PlaceOperation };
  act: string;
  roles: Readonly<Record<string, string>>;
  batch: number;
  chosen: readonly LineOffer[];
  exampleShown: number;
}): PlaceBoardOffer[] {
  const { pkg, act, roles, chosen } = input;
  if (isPartsOperation(pkg.operation)) return placePartsBoardOffers({ ...input, pkg: pkg as OperationPackage & { operation: PartsOperation } });
  const out: PlaceBoardOffer[] = [];
  const has = (id: string) => Object.hasOwn(roles, id);
  const said = (keys: readonly string[]) => chosen.some((o) => keys.includes(o.key));
  const mark = (objectId: string, target: Record<string, unknown>, style: "highlight" | "circle", i: number): Command =>
    ({ op: "mark", id: `pv-${input.batch + 1}-${i}`, target: { objectId, ...target }, style } as unknown as Command);
  if (act === "example_step") {
    const ex = pkg.easierExample.operation as PlaceOperation;
    const e = factsOf(ex);
    if (!has("example") && String(ex.operands[0]).length <= 6) out.push({ id: "example.chart", shows: `a place-value chart of the easier example's number, ${e.vars.number}`, commands: (place) => [{ op: "place_chart", id: "example", number: String(ex.operands[0]), place } as unknown as Command] });
    if (chosen.some((o) => o.line === "example.step")) {
      out.push({ id: "example.band", shows: `color the ${ex.place} place of the easier example`, commands: () => [mark("example", { part: "piece", piece: `band-${chartPlace(ex.place)}` }, "highlight", 0)] });
      if (ex.ask === "value" && chosen.some((o) => o.key === "example.value")) {
        out.push({ id: "example.value", shows: `write ${e.vars.answer} as the value of the ${ex.place} digit of the easier example`, commands: () => [
          { op: "put", target: { objectId: "example", part: "cell", rowId: "value", column: chartPlace(ex.place) }, value: String(e.answer) } as unknown as Command,
          { op: "put", target: { objectId: "example", part: "row", rowId: "equation" }, value: `${e.digit} × ${e.vars.perOne} = ${e.vars.answer}` } as unknown as Command,
        ] });
      }
    }
    return out;
  }
  const op = pkg.operation;
  const f = factsOf(op);
  const value = op.ask === "value";
  const blank = !value || f.digit === 0;
  if (!has("question") && String(op.operands[0]).length <= 6) {
    out.push({
      id: "question.chart",
      shows: blank ? `a place-value chart of the places of ${f.vars.number}, with no digits written` : `a place-value chart of ${f.vars.number}`,
      commands: (place) => [{ op: "place_chart", id: "question", number: String(op.operands[0]), ...(blank ? { blank: true } : {}), place } as unknown as Command],
    });
  }
  if (said(BAND_KEYS)) out.push({ id: "question.band", shows: `color the ${op.place} place on the chart`, commands: () => [mark("question", { part: "piece", piece: `band-${chartPlace(op.place)}` }, "highlight", 0)] });
  if (value && !blank && said(CIRCLE_KEYS)) out.push({ id: "question.circle", shows: `circle the digit in the ${op.place} place`, commands: () => [mark("question", { part: "cell", rowId: "digits", column: chartPlace(op.place) }, "circle", 1)] });
  if (chosen.some((o) => o.line === "answer.right")) {
    const digitCell = { op: "put", target: { objectId: "question", part: "cell", rowId: "digits", column: chartPlace(op.place) }, value: String(f.digit) } as unknown as Command;
    const cells: Command[] = value
      ? [
        ...(blank ? [digitCell] : []),
        { op: "put", target: { objectId: "question", part: "cell", rowId: "value", column: chartPlace(op.place) }, value: String(f.answer) } as unknown as Command,
        { op: "put", target: { objectId: "question", part: "row", rowId: "equation" }, value: `${f.digit} × ${f.vars.perOne} = ${f.vars.answer}` } as unknown as Command,
      ]
      : [{ op: "put", target: { objectId: "question", part: "cell", rowId: "digits", column: chartPlace(op.place) }, value: String(f.digit) } as unknown as Command];
    out.push({ id: "question.answer", shows: `write the checked answer ${f.vars.answer} on the chart`, commands: () => [
      ...cells, { op: "put", target: { objectId: "question", part: "row", rowId: "answer" }, value: f.vars.answer } as unknown as Command,
    ] });
  }
  return out;
}
