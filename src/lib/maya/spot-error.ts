import { equivalent, operationResult, operationText, type AnswerValue, type Operation, type OperationPackage, type WorkedStep } from "@/lib/question-package";
import { claimStep } from "@/lib/maya-teaching/claim";
import { readSpotItem, spotExampleShown } from "@/lib/maya-teaching/spot-item";
import { claimStepHeard, type SessionClaim } from "./claim";
import { framedLines, type FrameState } from "./missing-number";
import { plainNumber, valuesIn, wholeTurn } from "./numbers";
import { speechWords } from "./speech";
import { placeOpeningText } from "@/lib/question-package-place-value";
import type { ChildAnswer } from "./proposal";
import type { LineId, LineOffer, PackageLines, Slots } from "./lines";

type ClaimStep = Extract<WorkedStep, { kind: "claim-compare" }>;
const choice = (value: string): AnswerValue => ({ type: "choice", value });

export const isSpot = (pkg: OperationPackage | null | undefined): boolean => pkg?.item?.format === "spot-the-error";

export function spotSessionPackage(pkg: OperationPackage): { pkg: OperationPackage } | { held: string } | null {
  if (!isSpot(pkg)) return null;
  const held = { held: "Maya cannot teach this spot-the-error question yet" };
  const spot = readSpotItem(pkg);
  const result = operationResult(pkg.operation);
  if (!spot || result.type !== "number" || !equivalent(pkg.answer.value, result) || spot.fix !== result.value) return held;
  const holds = result.value === spot.shown;
  if (spot.right !== (holds ? "Yes" : "No")) return held;
  const exampleResult = operationResult(pkg.easierExample.operation);
  if (exampleResult.type !== "number") return held;
  const printed = [...(pkg.operation.operands as unknown[]).filter((v): v is number => typeof v === "number"),
    ...valuesIn(pkg.text).flatMap((v) => (v.type === "number" ? [v.value] : [])),
    ...(pkg.text.match(/\d+/g) ?? []).map(Number)];
  const exampleShown = spotExampleShown(exampleResult.value, { value: result.value, shown: spot.shown, printed });
  if (exampleShown === null) return held;
  const word = (h: boolean) => (h ? "yes" : "no");
  const work = (steps: WorkedStep[], value: number, shown: number): WorkedStep[] => [
    ...steps.filter((s) => s.kind !== "result"),
    claimStep({ relation: "equal", value, shown, holds: value === shown }),
    { id: "result", kind: "result", value: choice(word(value === shown)) },
  ];
  return {
    pkg: {
      ...pkg,
      answer: { value: choice(word(holds)), accepted: [], unit: null },
      steps: work(pkg.steps, result.value, spot.shown),
      wrongAnswers: [
        { value: choice(word(!holds)), cause: "claim", description: "Ticks the other word.", step: "claim" },
        ...pkg.wrongAnswers.map((w) => ({ ...w, step: null })),
      ],
      easierExample: { ...pkg.easierExample, answer: choice("no"), steps: work(pkg.easierExample.steps, exampleResult.value, exampleShown) },
    },
  };
}

export function spotView(pkg: OperationPackage): OperationPackage {
  if (!isSpot(pkg) || pkg.answer.value.type === "choice") return pkg;
  const made = spotSessionPackage(pkg);
  return made && "pkg" in made ? made.pkg : pkg;
}

const compareIn = (steps: readonly WorkedStep[]) => steps.find((s): s is ClaimStep => s.kind === "claim-compare");

export function spotFix(pkg: OperationPackage | null): number | null {
  return pkg && isSpot(pkg) ? compareIn(pkg.steps)?.value ?? null : null;
}

function nameOf(op: Operation, steps: readonly WorkedStep[]): string {
  const framed = framedLines(steps);
  return framed ? `the missing number in ${framed.printed}` : operationText(op);
}
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export const SPOT_TEMPLATES = {
  "question.spot": [
    "First, {opening}. Then check the answer given.", "Let's find {opening}. Then check the answer given.",
    "Find {opening}. Then check the answer given.", "Find {opening} first. Then check the answer given.",
  ],
  "example.intro.spot": [
    "Let's try an easier one first. {ask}", "Here's a smaller one to warm up. {ask}", "Let me show you an easier one. {ask}",
    "First, a smaller one. {ask}", "I'll show you an easier one first. {ask}",
  ],
  "example.spot.compare": [
    "{Name} is {value}. The answer given was {shown}.", "We get {value} for {name}. The answer given was {shown}.",
    "So {name} is {value}. The page says {shown}.", "{Name} is {value}. The page shows {shown}.", "We found {value}. The answer given was {shown}.",
  ],
  "example.spot": [
    "So it's not right. We tick no and write {value} in the Fix it box.", "{value} is not {shown}. We tick no and write {value} to fix it.",
    "The answer given is not right. We tick no and write {value} in the Fix it box.", "It does not match. We tick no, and the fix is {value}.",
    "{shown} is not right. We tick no and write {value}.",
  ],
  "try.spot": [
    "Now yours. Find {name}. Then check the answer given, {shown}.", "Your turn: find {name}. Then we check {shown}.",
    "Now you try. What is {name}? Then we check the answer given.", "Your turn. Work out {name}. Then we look at {shown}.",
    "Now yours: what is {name}? Then we check {shown}.",
  ],
  "invite.spot.find": [
    "What is {name}? Then we check the answer given, {shown}.", "Now find {name}. Then we compare it with {shown}.",
    "So what is {name}? Then we look at {shown}.", "Put it together: what is {name}? Then we check {shown}.",
    "Tell me {name}. Then we check the answer given, {shown}.",
  ],
  "point.spot.find": [
    "Put your work together to get {name}. Then compare it with {shown}.", "Your steps make {name}. Then we check the answer given, {shown}.",
    "Join your work for {name}. Then we look at {shown}.", "Use your steps to find {name}. Then we check {shown}.",
    "Your work gives {name}. Then we compare it with {shown}.",
  ],
  "operation.spot.find": [
    "Work out {name} from your steps. Then check it against {shown}.", "Find {name} from what you worked out. Then compare it with {shown}.",
    "Finish {name} first. Then we check the answer given, {shown}.", "Finish your work for {name}. Then we look at {shown}.",
    "Use what you worked out to get {name}. Then we check {shown}.",
  ],
  "right.spot.find": ["That's it: {name} is {value}.", "Good work: {name} is {value}.", "You got it: {name} is {value}.", "Nice: {name} is {value}.", "Great: {name} is {value}."],
  "invite.spot": [
    "Is the answer given right? Tick yes or no.", "Now check it. Is {shown} right? Tick yes or no.", "Last part. Is the answer given right? Tick yes or no.",
    "Let's check. Is the answer given, {shown}, right? Tick yes or no.", "Now look at the answer given. Is it right? Tick yes or no.",
  ],
  "point.spot": [
    "We found {value}. The answer given is {shown}. Is it right? Tick yes or no.", "Our number is {value}. The page says {shown}. Tick yes or no.",
    "Look at {value} and {shown}. Is the answer given right? Tick yes or no.", "You found {value}. The answer given says {shown}. Tick yes or no.",
    "Compare {value} with {shown}. Is the answer given right? Tick yes or no.",
  ],
  "compare.spot": [
    "{compare} Is the answer given right? Tick yes or no.", "Look: {compare} So, tick yes or no?", "{compare} Do you tick yes or no?",
    "Here is the check: {compare} Tick yes or no?", "{compare} So is the answer given right? Tick yes or no.",
  ],
  "answer.spot": [
    "Well done! {Name} is {value}, not {shown}. You tick no.", "That's it! {Name} is {value}, not {shown}. So you tick no.",
    "Exactly! The answer given, {shown}, is not right. It's {value}. You tick no.", "You got it! {Name} is {value}. So {shown} is not right.",
    "Great work! {Name} is {value}. The answer given, {shown}, is not right.",
  ],
  "answer.spot.holds": [
    "Well done! {Name} is {value}, the same as the answer given. You tick yes.", "That's it! {Name} is {value}. The answer given is right.",
    "You got it! {value} matches the answer given. You tick yes.", "Great work! {Name} is {value}. It matches the answer given.",
    "Nice work! {value} is the answer given. You tick yes.",
  ],
  "write.spot": [
    "Tick no, and write {value} in the Fix it box.", "Now tick no on your page, and write {value} in the Fix it box.",
    "Please tick no. Write {value} in the Fix it box.", "Tick no on your page. Then write {value} in the Fix it box.",
    "On your page, tick no and write {value} in the Fix it box.",
  ],
  "write.spot.holds": [
    "Tick yes on your page. The Fix it box stays empty.", "Please tick yes. There is nothing to fix.", "Now tick yes on your page. No fix needed.",
    "Tick yes on your page. You don't need a fix.", "Please tick yes. Leave the Fix it box empty.",
  ],
  "write.spot.yours": [
    "Please tick your answer, and write your fix in the Fix it box.", "Go ahead and tick your answer. Then fix it if it needs it.",
    "Tick your answer on your page, and fix it in the box if it needs it.", "Please tick your answer. Then write your fix in the box if it needs one.",
    "Tick yes or no on your page. Fix it in the box if it needs it.",
  ],
  "confirm.spot.said": [
    "You said {heard}. Do you tick {heard}?", "So you tick {heard}?", "Just checking: do you tick {heard}?", "I heard {heard}. Is that what you tick?",
    "Did you mean {heard}? Is that the one you tick?",
  ],
  "confirm.spot": ["Do you tick yes or no?", "Is the answer given right: yes or no?", "Tell me one word: yes or no?", "Which do you tick: yes or no?", "Yes or no: which do you tick?"],
} as const satisfies Record<string, readonly string[]>;
export type SpotTemplateKey = keyof typeof SPOT_TEMPLATES;

export const SPOT_FRAME = "Then check {shown}.";

export type SpotOffer = (line: LineId, key: SpotTemplateKey, vars: Record<string, string | number>, extra?: Omit<LineOffer, "line" | "texts" | "key">) => LineOffer;

const compareOf = (value: number, shown: number) => (value === shown ? `${value} and ${shown} are the same number.` : `${value} is not ${shown}.`);

const onStep = (offers: LineOffer[], step: string): LineOffer[] => offers.map((o) => ({ ...o, slots: { ...o.slots, step } as Slots }));

export function spotLines(pkg: OperationPackage, lines: PackageLines, shared: PackageLines, makeOffer: SpotOffer): PackageLines {
  const offer: SpotOffer = (...args) => {
    const o = makeOffer(...args);
    const fits = o.texts.map((_, i) => i).filter((i) => speechWords(o.texts[i]) <= 25);
    const keep = fits.length > 0 ? fits : [o.texts.reduce((best, t, i) => (speechWords(t) < speechWords(o.texts[best]) ? i : best), 0)];
    return { ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) };
  };
  const compare = compareIn(pkg.steps);
  const exCompare = compareIn(pkg.easierExample.steps);
  if (!isSpot(pkg) || pkg.answer.value.type !== "choice" || !compare || !exCompare) return lines;
  const { value, shown, holds } = compare;
  const name = nameOf(pkg.operation, pkg.steps);
  const exName = nameOf(pkg.easierExample.operation, pkg.easierExample.steps);
  const opening = pkg.operation.kind === "place-value" ? placeOpeningText(pkg.operation) : framedLines(pkg.steps) ? "the missing number" : operationText(pkg.operation);
  const vars = { name, Name: capital(name), opening, value, shown, compare: compareOf(value, shown) };
  const step = (id: string, level: 0 | 1 | 2): Pick<LineOffer, "slots" | "level"> => ({ slots: { step: id } as Slots, level });
  const board = pkg.operation.kind === "place-value" ? {} : { board: framedLines(pkg.steps)?.printed ?? operationText(pkg.operation) };
  const noFix = (offers: LineOffer[]) => offers.map((o) => {
    const keep = o.texts.map((_, i) => i).filter((i) => !valuesIn(o.texts[i]).some((v) => equivalent(v, { type: "number", value })));
    return { ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) };
  }).filter((o) => o.texts.length > 0);
  const frame = SPOT_FRAME.replace("{shown}", String(shown));
  const compareHelp = (): LineOffer[] => {
    if (pkg.operation.kind !== "place-value") {
      return [
        offer("step.invite", "invite.spot.find", vars, step("claim", 0)),
        offer("step.point", "point.spot.find", vars, step("claim", 1)),
        offer("step.operation", "operation.spot.find", vars, step("claim", 2)),
      ];
    }
    return noFix(onStep(lines.help("result"), "claim")).map((o) => {
      if (o.line === "chart.open") return o;
      const keep = o.texts.map((_, i) => i).filter((i) => speechWords(`${o.texts[i]} ${frame}`) <= 25);
      return { ...o, texts: keep.map((i) => `${o.texts[i]} ${frame}`), wordingIds: keep.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) };
    }).filter((o) => o.texts.length > 0);
  };
  const resultHelp = (): LineOffer[] => [
    offer("step.invite", "invite.spot", vars, step("result", 0)),
    offer("step.point", "point.spot", vars, step("result", 1)),
    offer("step.operation", "compare.spot", vars, step("result", 2)),
  ];
  const ask = `${capital(exName)}: the answer given is ${exCompare.shown}. Is it right?`;
  return {
    ...lines,
    question: () => [offer("question.problem", "question.spot", vars, { slots: {}, ...board })],
    exampleIntro: () => [offer("example.intro", "example.intro.spot", { ask }, { slots: {} })],
    exampleStep: (id: string) => {
      if (id === "claim") return [offer("example.step", "example.spot.compare", { name: exName, Name: capital(exName), value: exCompare.value, shown: exCompare.shown }, { slots: { step: id } })];
      if (id === "result") return [offer("example.step", "example.spot", { value: exCompare.value, shown: exCompare.shown }, { slots: { step: id } })];
      return lines.exampleStep(id);
    },
    tryTarget: () => [offer("try.target", "try.spot", vars, { slots: {}, ...board })],
    help: (id: string, framing?: FrameState, compact?: boolean) =>
      id === "claim" ? compareHelp() : id === "result" ? resultHelp() : lines.help(id, framing, compact),
    rightStep: (id: string) => (id === "claim"
      ? [offer("check.right_step", "right.spot.find", vars, { slots: { step: id }, requires: { answer: "right", step: id } })]
      : lines.rightStep(id)),
    notYet: (id: string) => (id === "claim" ? shared.notYet(id) : lines.notYet(id)),
    answerRight: () => [offer("answer.right", holds ? "answer.spot.holds" : "answer.spot", vars, { slots: {} })],
    answerGive: () => [],
    answerParts: () => [],
    writeAnswer: () => [offer("write.answer", holds ? "write.spot.holds" : "write.spot", vars)],
    writeYours: () => [offer("write.yours", "write.spot.yours", {})],
    which: () => [offer("confirm.claim", "confirm.spot", {})],
    said: (word: string) => {
      const heard = word.toLowerCase();
      return heard === "yes" || heard === "no" ? [offer("confirm.word", "confirm.spot.said", { heard }, { slots: { heard } })] : [];
    },
    honestClose: () => shared.honestClose(),
    closeUnsolved: () => shared.honestClose(),
    stepIds: [...lines.stepIds.filter((id) => id !== "claim"), "claim"],
  };
}

function numberIn(text: string): number | null {
  const t = text.trim().replace(/(\d),(?=\d{3}\b)/g, "$1");
  return /^\d+$/.test(t) ? Number(t) : plainNumber(t);
}

const JUDGE = "(?:not right|wrong|right|correct|incorrect|yes|no)";
const LEAD = new RegExp(`^(?:(?:yes|no|nope|yeah)|(?:it's|it is|that's|that is)\\s+${JUDGE})[,.!]?\\s+(?:because\\s+)?`);
const TAIL = new RegExp(`,?\\s+so\\s+(?:it's\\s+|it is\\s+|that's\\s+)?${JUDGE}$`);
const NOT_SHOWN = /,?\s+not\s+(\S+)$/;
const FIX_FORMS = /^(?:it should be|it should say|should be|it's supposed to be|the right answer is|the correct answer is|the real answer is|the answer is|the fix is|the missing number is|the value is|the digit is)\s+(.+)$/;

export function spotStepHeard(input: { pkg: OperationPackage; text: string; uncertain: boolean; value: number; resultAsked: AnswerValue | null; shown: boolean }): boolean {
  const { pkg, value } = input;
  if (!isSpot(pkg) || input.uncertain || input.shown) return false;
  const body = wholeTurn(input.text);
  if (body === null) return false;
  const core = body.replace(LEAD, "").replace(TAIL, "").trim();
  const step = compareIn(pkg.steps);
  const notShown = NOT_SHOWN.exec(core);
  if (notShown && step && numberIn(notShown[1]) !== step.shown) return false;
  const said = notShown ? core.slice(0, notShown.index).trim() : core;
  if (said !== body && claimStepHeard({ text: said, uncertain: false, operation: pkg.operation, value, resultAsked: null, shown: false })) return true;
  const fix = FIX_FORMS.exec(said);
  if (fix) return numberIn(fix[1]) === value;
  const times = /^(.+?)\s+(?:times|x|×)\s+(.+?)\s+(?:is|equals|makes|=)\s+(.+)$/.exec(said);
  if (!times) return false;
  const [a, b, c] = [numberIn(times[1]), numberIn(times[2]), numberIn(times[3])];
  const pair = (x: number, y: number) => (a === x && b === y) || (a === y && b === x);
  const digit = pkg.steps.find((s) => s.kind === "read-digit");
  if (digit?.kind === "read-digit") return c === value && pair(digit.digit, digit.worth);
  return false;
}

export function spotAnswers(pkg: OperationPackage | null, answers: ChildAnswer[] | undefined, done: readonly string[]): ChildAnswer[] | undefined {
  if (!pkg || !isSpot(pkg) || !answers) return answers;
  const fixKnown = done.includes("claim") || answers.some((a) => a.step === "claim" && a.verdict === "right" && (a.problem ?? "target") === "target");
  if (fixKnown) return answers;
  const out = answers.filter((a) => !(a.step === "result" && a.verdict === "right" && (a.problem ?? "target") === "target" && a.value.type === "choice"));
  return out.length > 0 ? out : undefined;
}

export function spotReveals(pkg: OperationPackage, act: string, texts: readonly string[], c: SessionClaim | null, fixDone: boolean, said: { word: string | null; values: readonly AnswerValue[] }): boolean {
  if (!isSpot(pkg) || !c || act === "example_step") return false;
  const tick = new RegExp(`\\btick\\s+${c.word}\\b(?!\\s+or\\b)`, "i");
  if (!(act === "confirm" && said.word === c.word) && texts.some((t) => tick.test(t))) return true;
  const fix = spotFix(pkg);
  if (fix === null || fixDone || fix === c.shown) return false;
  const own = (pkg.operation.operands as unknown[]).some((v) => v === fix);
  const fixValue: AnswerValue = { type: "number", value: fix };
  if (own || (act === "confirm" && said.values.some((v) => equivalent(v, fixValue)))) return false;
  return texts.some((t) => valuesIn(t).some((v) => equivalent(v, fixValue)));
}

export function spotScope(step: WorkedStep): [number, number][] {
  if (step.kind !== "claim-compare" || step.value === step.shown || step.shown <= 0) return [];
  const [hi, lo] = step.value > step.shown ? [step.value, step.shown] : [step.shown, step.value];
  for (let k = 1; k <= 6; k++) if (lo * 10 ** k === hi) return [[lo, 10 ** k]];
  return [];
}
