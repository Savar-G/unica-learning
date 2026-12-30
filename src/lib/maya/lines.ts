import {
  equivalent,
  operationText as baseOperationText,
  sameValue,
  stepText,
  valueText as baseValueText,
  type AnswerValue,
  type FractionParts,
  type OperationPackage,
  type Place,
  type WorkedStep,
} from "@/lib/question-package";
import { spokenQuestion, v2PrintedPrompt } from "./spoken-question";
import { patternOf } from "./pattern";
import { PATTERN_OPENING, PATTERN_TEMPLATES, patternClose, patternExampleShow, patternHelp, patternTopHint } from "./pattern-lines";
import { simplestWords, teachSteps } from "./fractions";
import { topicFrame, topicQuestion } from "./topic-frame";
import { evaluateFrame, partAt, withEvaluateExample } from "./evaluate";
import { mixedView } from "./mixed";
import { EVALUATE_TEMPLATES, partEquation, partHelp, partShow } from "./evaluate-lines";
import { CLAIM_TEMPLATES, claimLines, claimShow, claimView } from "./claim";
import { MULTIPLE_TEMPLATES, multipleEquation, multipleHelp, multipleShow, multipleWhere } from "./multiples";
import { CLOCK_TEMPLATES, clockExpr, clockHelp, clockSaid, clockShow, clockWhere } from "./clock-lines";
import { placeValueLines, type PlaceValueTemplateKey } from "./place-value-lines";
import { placeOpeningText } from "@/lib/question-package-place-value";
import { frameInvite, frameLead, framedLines, frameWhy, MISSING_TEMPLATES, type FrameState, type FramedLines } from "./missing-number";
import { showTrial, trialEquation, trialFeedback, trialHelp, trialRight, TRIAL_RESULT_KEY, TRIAL_TEMPLATES, type TrialLine } from "./trial-factor";
import { comparisonOf } from "./comparison";
import { COMPARISON_TEMPLATES, comparisonLines } from "./comparison-lines";
import { ENGLISH_ONLY_LINES } from "./english-only";
import { SPOT_TEMPLATES, spotLines, spotView } from "./spot-error";

const valueText = (v: AnswerValue) => clockSaid(v) ?? baseValueText(v);
const operationText = (op: Parameters<typeof baseOperationText>[0]) => clockExpr(op) ?? baseOperationText(op);

export const LINES_VERSION = 22;

export const LINE_IDS = [
  "about.ai",
  "about.no_secret",
  "shorter.prompt",
  "answer.area",
  "open.hello",
  "question.problem",
  "question.read",
  "chart.open",
  "assess.ask",
  "example.intro",
  "example.step",
  "try.target",
  "step.invite",
  "step.point",
  "step.regroup",
  "step.operation",
  "step.show",
  "check.right_step",
  "check.not_yet",
  "check.equal",
  "check.explain",
  "check.thinking",
  "check.together",
  "check.guess",
  "check.method",
  "check.fix",
  "step.why",
  "step.order",
  "answer.right",
  "answer.give",
  "answer.parts",
  "write.answer",
  "write.yours",
  "confirm.heard",
  "confirm.which",
  "confirm.answer",
  "confirm.claim",
  "confirm.word",
  "input.other",
  "redirect.back",
  "redirect.decline",
  "redirect.workbook",
  "close.solved",
  "close.together",
  "close.honest",
  "close.stuck",
  "repair.sorry",
  "held.hello",
  "held.cannot",
  "held.next",
] as const;
export type LineId = (typeof LINE_IDS)[number];

export interface Slots {
  step?: string;
  sentence?: number;
  heard?: string;
  other?: string;
}

export interface LineChoice {
  line: LineId;
  slots?: Slots;
}

export interface LineOffer {
  line: LineId;
  slots: Slots;
  level?: 0 | 1 | 2 | 3;
  requires?: { answer: "right" | "wrong" | "equal"; step: string; heard?: string };
  texts: string[];
  wordingIds?: string[];
  key: TemplateKey | PlaceValueTemplateKey;
  filled?: Record<string, string | number>;
  board?: string;
}

export const TEMPLATES = {
  ...COMPARISON_TEMPLATES,
  "about.ai": ["I'm not a real person. I'm an AI helper."],
  "about.no_secret": [
    "I can't be a secret friend. I don't keep secrets. A grown-up you trust is a good person to talk to.",
    "I'm an AI. I can't keep secrets. A grown-up you trust can help.",
    "I can't keep secrets, but I'm glad you told me. You can tell a grown-up you trust.",
    "I can't be a secret friend. A grown-up you trust is great to talk to.",
  ],
  "shorter.prompt": ["What part should we try again?"],
  "answer.area": ["So the area is {answer} {unit}."],
  "input.spoken": ["You can say your answer again."],
  "open.hello": [
    "Hi, I'm Maya, an AI helper.", "Hello! I'm Maya. I'm an AI, here to help you.", "Hi there! I'm Maya, an AI math helper.",
    "Hey! I'm Maya, an AI helper for your workbook.", "Hello, I'm Maya. I'm an AI. I'm here to help.", "Hi! My name is Maya. I'm an AI helper.",
  ],
  "question.problem": [
    "Today we're working on {expr}.", "Our question is {expr}.", "Let's work on {expr} together.", "We're doing {expr} today.",
    "This one is {expr}.", "Here's our question: {expr}.",
  ],
  "question.framed": [
    "{frame} Our question is {expr}.", "{frame} So our question is {expr}.", "{frame} So we work on {expr}.",
    "{frame} So this one is {expr}.", "{frame} Here's our question: {expr}.",
  ],
  "question.read": [
    "The question says: {sentence}", "Let's read it again: {sentence}", "Here's the question: {sentence}", "It says: {sentence}",
    "Let's read it together: {sentence}", "Here's what it says: {sentence}",
  ],
  "assess.ask": [
    "What did you try for {expr}?", "How did you start {expr}?", "Tell me what you did on {expr} so far.", "What have you done on {expr} so far?",
    "How far did you get with {expr}?", "Can you show me how you began {expr}?",
  ],
  "question.claim.framed": [
    "{frame} First we work out {expr}.", "{frame} Let's work out {expr} first.", "{frame} We start with {expr}.",
    "{frame} Let's find {expr} first.", "{frame} First, let's find {expr}.",
  ],
  "assess.framed": [
    "{frame} What did you try for {expr}?", "{frame} How did you start {expr}?", "{frame} What have you done on {expr}?",
    "{frame} What did you do for {expr}?", "{frame} How did you begin {expr}?",
  ],
  "example.intro": [
    "Let's try an easier one first: {expr}.", "Here's a smaller one to warm up: {expr}.", "Let me show you an easier one: {expr}.",
    "Let's warm up with an easier one: {expr}.", "First, a smaller one: {expr}.", "I'll show you an easier one first: {expr}.",
  ],
  "example.framed": [
    "Easier one. {frame} It is {expr}.", "A smaller one. {frame} It is {expr}.", "An easier one. {frame} It is {expr}.",
    "Smaller one first. {frame} It is {expr}.", "Warm-up. {frame} It is {expr}.",
  ],
  "example.step": ["{show}", "Watch this. {show}", "Here's how. {show}", "Look. {show}", "Follow along. {show}", "Like this. {show}"],
  "example.result": ["So {show}.", "And that's it: {show}.", "There we go: {show}.", "All done: {show}.", "So in the end, {show}."],
  "try.target": [
    "Now you try yours: {expr}.", "Your turn! Try {expr}.", "Can you try {expr} the same way?", "Now it's your turn with {expr}.",
    "Let's go back to yours: {expr}. You try it.", "Over to you! Try {expr} the same way.",
  ],

  "step.invite": [
    "Let's look at {where}. What can you do there?", "Let's think about {where}. What do you think?", "What could you try for {where}?",
    "Let's go to {where}. What do you think?", "Let's try {where}. What would you do?", "How about {where}? What can you do there?",
  ],
  "invite.result": [
    "Now put it all together. What is {expr}?", "Every part is done. So what is {expr}?", "So what is {expr}?",
    "Now say the whole answer. What is {expr}?", "Put the parts together. What does {expr} make?", "You have all the pieces. What is {expr}?",
  ],

  "point.add": [
    "Look at the {place}: {list}.", "Find the {place}. They are {list}.", "Let's look at the {place} column: {list}.",
    "In the {place} we have {list}.", "The {place} are {list}.", "Look at the {place} column. It has {list}.",
  ],
  "point.add.carry": [
    "Look at the {place}: {list}, and the {carry} you carried.", "In the {place} we have {list}, plus the carried {carry}.",
    "Don't forget the carried {carry} in the {place}. It goes with {list}.", "The {place} have {list}, and the {carry} you carried.",
    "Look at the {place} column: {list}, and the carried {carry} on top.",
  ],
  "point.add.single": [
    "Look at the {place}. There is only a {term} there.", "The {place} have just the {term}.", "Only the {term} is in the {place}.",
    "In the {place}, there's just a {term}.", "Look at the {place}: there's only the {term}.",
  ],
  "regroup.add": [
    "{eq}. {total} is {carry} {big} and {write} {small}. Write {write} in the {from}. Carry {carry} {big} to the {to}.",
    "{eq}. {total} is {carry} {big} and {write} {small}. Write just {write} in the {from}. Move {carry} {big} to the {to}.",
    "{total} is {carry} {big} and {write} {small}. Only the {write} goes in the {from}. The {carry} {big} goes to the {to}.",
    "{eq}. Split {total} into {carry} {big} and {write} {small}. Write {write} in the {from}. Carry {carry} {big} to the {to}.",
    "{eq}. {total} has {carry} {big} and {write} {small}. The {write} stays in the {from}. The {carry} {big} goes to the {to}.",
  ],
  "regroup.why": [
    "Ten {from} make 1 {unit}. So {total} {from} is {carry} {big} and {write} {small}.",
    "A column holds up to 9. {total} {from} is too many. So {carry} {big} goes to the {to}.",
    "Bundle 10 {from} together. That bundle is 1 {unit}. It goes in the {to}.",
    "Think of {total} {from}. Ten of them trade for 1 {unit}. That 1 {unit} goes to the {to}.",
    "Count out 10 {from}. Those 10 make 1 {unit}. That is the {carry} in the {to}.",
  ],
  "operation.add": [
    "Add the {place}: {sum}. What do you get?", "What is {sum}?", "Let's add the {place}: {sum}.", "Add up the {place}: {sum}.",
    "What do you get for {sum}?", "Can you add {sum}?",
  ],
  "operation.add.single": [
    "Bring down the {term} in the {place}.", "There is nothing to add in the {place}. Bring down the {term}.", "Just bring down the {term} in the {place}.",
    "The {place} only have the {term}. Bring it down.", "Bring the {term} straight down in the {place}.",
  ],

  "point.subtract": [
    "Look at the {place}: {have} on top and {bottom} below.", "In the {place}, the top is {have} and the bottom is {bottom}.",
    "Find the {place}: {have} and {bottom}.", "The {place} have {have} on top and {bottom} at the bottom.",
    "Look at the {place} column: {have} over {bottom}.",
  ],
  "point.subtract.lent": [
    "The {place} gave 1 to the {next}. Now there are {have} on top. Below is {bottom}.",
    "Look at the {place}. They gave 1 to the {next}. The top is {have} now. The bottom is {bottom}.",
    "The {place} lent 1 to the {next}. So the top is {have} now. The bottom is {bottom}.",
    "The {place} gave 1 to the {next}. Now they have {have} on top and {bottom} below.",
    "Remember, the {place} gave 1 to the {next}. Now it's {have} on top and {bottom} below.",
  ],
  "point.subtract.single": [
    "Look at the {place}: {have} on top, and nothing to take away.", "The {place} have {have} on top and nothing below.",
    "In the {place}, there's {have} on top and nothing underneath.", "Only {have} is in the {place}, with nothing below it.",
    "Look at the {place}: just {have} on top.",
  ],
  "regroup.subtract": [
    "{have} is less than {bottom}. So regroup 1 {big} as 10 {place}.", "We need more {place}: trade 1 {big} for 10 {place}.",
    "Regroup 1 {big} as 10 {place}. Now {have} becomes {from}.", "{have} is smaller than {bottom}. So trade 1 {big} for 10 {place}.",
    "There aren't enough {place}. So regroup 1 {big} as 10 {place}.", "Take 1 {big} and make it 10 {place}. Now {have} becomes {from}.",
  ],
  "subtract.order": [
    "We take the bottom number from the top one. {have} is less than {bottom}. So we regroup.",
    "In subtraction, the top comes first. We can't swap {have} and {bottom}.",
    "We can't flip it and take {have} from {bottom}. So we regroup first.",
    "Order matters here. The top is {have}. We take {bottom} away from it.",
    "The top number goes first. Here it's {have}. We need more {place} to take {bottom}.",
  ],
  "subtract.why": [
    "One of the {leftCount} {leftPlace} becomes 10 {place}. Now there are {leftAfter} {leftPlace} and {from} {place}.",
    "Trade 1 {big} for 10 {place}. The {leftCount} {leftPlace} become {leftAfter} {leftPlace}, with {from} {place}.",
    "The 10 {place} come from 1 {big}. That changes {leftCount} {leftPlace} to {leftAfter} {leftPlace}, with {from} {place}.",
    "Use 1 of the {leftCount} {leftPlace} for 10 {place}. This leaves {leftAfter} {leftPlace} and {from} {place}.",
    "Change 1 {big} into 10 {place}. Instead of {leftCount} {leftPlace}, there are {leftAfter} {leftPlace} and {from} {place}.",
  ],
  "operation.subtract": [
    "Subtract the {place}: {from} − {bottom}. What do you get?", "What is {from} − {bottom}?", "Now take {bottom} away from {from}.",
    "Subtract {from} − {bottom} in the {place}.", "What do you get for {from} − {bottom}?", "In the {place}, what is {from} − {bottom}?",
  ],
  "operation.subtract.single": [
    "Bring down the {from} in the {place}.", "There is nothing to take away in the {place}. Bring down the {from}.",
    "Just bring down the {from} in the {place}.", "The {place} have only the {from}. Bring it down.",
    "Bring the {from} straight down in the {place}.",
  ],
  "operation.subtract.none": [
    "There is nothing to write in the {place}.", "The {place} stay empty. A number does not start with 0.",
    "Leave the {place} empty. A number does not start with 0.", "Nothing goes in the {place}. A number does not start with 0.",
    "We don't write anything in the {place}.",
  ],

  "point.multiply": [
    "Look at the {top} in the {place} and the {by}.", "Find the {top} on top and the {by} below.", "We use the {top} and the {by} next.",
    "Next, the {top} in the {place} and the {by}.", "Look at the {top} on top and the {by} at the bottom.",
  ],
  "point.multiply.carry": [
    "Look at the {carry} you carried.", "There's still a carried {carry}.", "We still have the carried {carry}.",
    "Don't forget the {carry} you carried.", "The carried {carry} is still there.",
  ],
  "operation.multiply": [
    "Multiply {top} × {by}. What do you get?", "What is {top} × {by}?", "Let's multiply {top} × {by}.", "What do you get for {top} × {by}?",
    "Can you work out {top} × {by}?", "Now multiply {top} × {by}.",
  ],
  "operation.multiply.carry": [
    "Multiply {top} × {by}. Then add the carried {carry}.", "What is {top} × {by} + {carry}?", "Do {top} × {by}. Then add the {carry} you carried.",
    "Work out {top} × {by}. Then add the carried {carry}.", "Multiply {top} × {by}. Don't forget to add the {carry}.",
  ],
  "operation.multiply.last": [
    "Write the carried {carry} at the front.", "Now write the {carry} you carried.", "Put the carried {carry} at the front.",
    "The carried {carry} goes at the front.", "Write the {carry} you carried at the front of the row.",
  ],

  "point.row": ["Look at the whole {row} row.", "Let's read the {row} row.", "Now look at all of the {row} row.", "Let's see the whole {row} row.", "Look across the {row} row."],
  "point.row.zeros": [
    "Start the {row} row with {zeros}. This is because the {by} is in the {row}.", "The {by} is in the {row}. So the row starts with {zeros}.",
    "The {by} is in the {row}. So begin the row with {zeros}.", "The {row} row starts with {zeros}. The {by} is in the {row}.",
    "Begin the {row} row with {zeros}. The {by} is in the {row}.",
  ],
  "operation.row": ["The {row} row is {top} × {by}.", "What is {top} × {by}?", "The {row} row is for {top} × {by}.", "This row is {top} × {by}.", "Can you work out {top} × {by}?"],

  "point.point": [
    "Count the decimal places in both numbers.", "How many digits are after the points in both numbers?", "Look at the digits after the points in both numbers.",
    "Let's count the decimal places in both numbers.", "How many decimal places do both numbers have?",
  ],
  "operation.point": [
    "Together, the numbers have {places}.", "Count {places} from the right in {product}.", "The numbers have {places} together. Count {places} from the right in {product}.",
    "Both numbers together have {places}.", "In {product}, count {places} from the right.",
  ],

  "point.divide.first": ["Look at the {current}.", "Start with the {current}.", "Let's begin with the {current}.", "First, look at the {current}.", "We start at the {current}."],
  "point.divide": [
    "Bring down the {digit} to make {current}.", "Now bring down the {digit}. That makes {current}.", "Bring the {digit} down. Now we have {current}.",
    "Bring down the {digit}. Now it's {current}.", "Next, bring down the {digit} to make {current}.",
  ],
  "operation.divide": [
    "How many {by}s fit in {current}?", "What is {current} ÷ {by}?", "Divide {current} by {by}.", "How many times does {by} go into {current}?",
    "What do you get for {current} ÷ {by}?", "Can you work out {current} ÷ {by}?",
  ],

  ...EVALUATE_TEMPLATES,
  ...PATTERN_TEMPLATES,

  "point.common": [
    "Look at the denominators: {a} and {b}. They are not the same.", "The denominators are {a} and {b}. They are different.",
    "Check the denominators first. One is {a}. The other is {b}.", "The parts are not the same size. The denominators are {a} and {b}.",
    "Find the denominators. They are {a} and {b}. They don't match.", "We need parts of the same size. Right now the denominators are {a} and {b}.",
  ],
  "operation.common": [
    "Use {d} as the common denominator. Multiply the numerator and the denominator of {from} by {factor}.",
    "Make both denominators {d}. Multiply the top and the bottom of {from} by {factor}.",
    "The common denominator is {d}. Multiply {from} by {factor} on the top and the bottom.",
    "Let's use {d} as the denominator. Multiply the numerator and the denominator of {from} by {factor}.",
    "We want {d} as the denominator. Multiply both numbers in {from} by {factor}.",
    "Change {from} so its denominator is {d}. Multiply the numerator and the denominator by {factor}.",
  ],
  "operation.common.both": [
    "Use {d} as the common denominator. Multiply the top and bottom of {from} by {factor}. Multiply {from2} by {factor2} the same way.",
    "Make both denominators {d}. Multiply the top and bottom of {from} by {factor}. Multiply the top and bottom of {from2} by {factor2}.",
    "The common denominator is {d}. Multiply {from} by {factor} on the top and bottom. Multiply {from2} by {factor2} the same way.",
    "Let's use {d} as the denominator. For {from}, multiply the top and bottom by {factor}. For {from2}, multiply them by {factor2}.",
    "We want {d} as the denominator. Multiply both numbers in {from} by {factor}. Multiply both numbers in {from2} by {factor2}.",
  ],
  "point.combine": [
    "Both denominators are {d}. Look at the numerators: {a} and {b}.", "The denominators match. The numerators are {a} and {b}.",
    "Look at the numerators: {a} and {b}. The denominator is {d} for both.", "The parts are the same size. Look at the numerators, {a} and {b}.",
    "The denominators are both {d}. Find the numerators. They are {a} and {b}.", "Both fractions have {d} as the denominator. Now look at {a} and {b} on top.",
  ],
  "operation.combine.add": [
    "Add the numerators: {a} + {b}. Keep the denominator {d}.", "What is {a} + {b}? The denominator stays {d}.",
    "Add {a} + {b} for the new numerator. Keep {d} as the denominator.", "Add the tops: {a} + {b}. The bottom stays {d}.",
    "Work out {a} + {b}. That is the new numerator. The denominator stays {d}.", "Add the numerators, {a} + {b}. The denominator does not change. It stays {d}.",
  ],
  "operation.combine.subtract": [
    "Subtract the numerators: {a} − {b}. Keep the denominator {d}.", "What is {a} − {b}? The denominator stays {d}.",
    "Work out {a} − {b} for the new numerator. Keep {d} as the denominator.", "Subtract the tops: {a} − {b}. The bottom stays {d}.",
    "Work out {a} − {b}. That is the new numerator. The denominator stays {d}.", "Take {b} away from {a} in the numerators. The denominator stays {d}.",
  ],
  "point.wholes": [
    "Now look at the whole numbers: {a} and {b}.", "Next, find the whole numbers. They are {a} and {b}.",
    "The whole numbers are {a} and {b}.", "Now the whole numbers. One is {a}. The other is {b}.",
    "There are two whole numbers, {a} and {b}.", "Next come the whole numbers, {a} and {b}.",
  ],
  "point.wholes.borrowed": [
    "We took 1 whole from the {w}. Now the whole numbers are {a} and {b}.", "The {w} is now {a}. The other whole number is {b}.",
    "We used 1 whole from the {w}. That leaves {a}. The other whole number is {b}.", "The {w} gave 1 whole to the fraction. Now it is {a}. The other whole number is {b}.",
    "Remember, the {w} is now {a}. The whole numbers are {a} and {b}.", "1 whole is gone from the {w}. The whole numbers are now {a} and {b}.",
  ],
  "operation.wholes.add": [
    "Add the whole numbers: {a} + {b}.", "What is {a} + {b}?", "Work out {a} + {b} for the wholes.",
    "Add the wholes, {a} + {b}.", "Can you add {a} + {b}?", "How many wholes is {a} + {b}?",
  ],
  "operation.wholes.subtract": [
    "Subtract the whole numbers: {a} − {b}.", "What is {a} − {b}?", "Work out {a} − {b} for the wholes.",
    "Take {b} away from {a}.", "Can you work out {a} − {b}?", "How many wholes is {a} − {b}?",
  ],
  "point.regroup": [
    "Look at {n}/{d}. The numerator is not smaller than the denominator.", "{n}/{d} has {n} parts. {d} parts make 1 whole.",
    "Check {n}/{d}. It has enough parts to make a whole.", "It takes {d} parts to make 1 whole. {n}/{d} has enough.",
    "There are {n} parts of size 1/{d}. That is enough for a whole.", "Look at the fraction {n}/{d}. Is it 1 whole or more?",
  ],
  "operation.regroup": [
    "Take {d}/{d} out of {n}/{d}. That makes 1 more whole. Add it to the {w}.", "Make 1 whole from {d} of the parts. Then add 1 to {w}.",
    "Change {d}/{d} into 1 whole. Add that whole to the {w}.", "Take out {d} parts to make 1 whole. Add it to the {w}. How many wholes now?",
    "Use {d} of the {n} parts to make 1 whole. Add it to {w}.", "{d}/{d} makes 1 whole. Put it with the {w}. How many wholes now?",
  ],
  "operation.regroup.exact": [
    "{n}/{d} is 1 whole. Add it to the {w}.", "{n}/{d} makes exactly 1 whole. Add 1 to {w}.", "Change {n}/{d} into 1 whole. Add that whole to the {w}.",
    "{n}/{d} is the same as 1. Add it to the {w}. How many wholes now?", "Write {n}/{d} as 1 whole. Put it with the {w}.", "All {n} parts make 1 whole. Add it to the {w}.",
  ],
  "point.borrow": [
    "{a}/{d} is smaller than {b}/{d}. We can't take {b}/{d} away from it yet.", "Look at the numerators: {a} and {b}. {a} is smaller.",
    "We need to take away {b}/{d}, but we only have {a}/{d}.", "There are not enough parts in {a}/{d} to take away {b}/{d}.",
    "Check the numerators. {a} is less than {b}.", "{a}/{d} is not enough to take away {b}/{d}.",
  ],
  "point.borrow.whole": [
    "{w} has no fraction part. We need to take away {b}/{d}.", "There are no parts yet to take {b}/{d} from.",
    "{w} is a whole number. We need some parts to take away {b}/{d}.", "We need to take away {b}/{d}, but {w} has no parts.",
    "Look at {w}. It has no fraction to take {b}/{d} from.", "First we need some parts. {w} has none yet.",
  ],
  "operation.borrow": [
    "Take 1 whole from the {w}. 1 whole is {d}/{d}. Add it to {a}/{d}.", "Borrow 1 from {w}. That 1 is {d}/{d}. Put it with {a}/{d}.",
    "Change 1 whole from the {w} into {d}/{d}. Add it to {a}/{d}.", "Take 1 from {w} and make it {d}/{d}. What is {a}/{d} + {d}/{d}?",
    "Make 1 whole into {d} parts. Add them to {a}/{d}.", "Borrow 1 whole as {d}/{d}. Then {a}/{d} gets {d} more parts.",
  ],
  "operation.borrow.whole": [
    "Take 1 whole from the {w}. Write it as {d}/{d}.", "Borrow 1 from {w}. That 1 is {d}/{d}.",
    "Change 1 whole from the {w} into {d}/{d}.", "Take 1 from {w} and make it {d} parts.",
    "Make 1 whole into {d}/{d}. How many parts is that?", "Borrow 1 whole as {d}/{d}.",
  ],
  "point.simplify": [
    "Find a number that divides both {n} and {d}.", "Can {n} and {d} both be divided by the same number?", "Look for a number that goes into {n} and into {d}.",
    "Which number divides both {n} and {d} evenly?", "Is there a number that divides {n} and also {d}?", "Think of a number that {n} and {d} can both be divided by.",
  ],
  "operation.simplify": [
    "Divide the numerator and the denominator by {g}.", "Divide {n} and {d} by {g}.", "Both {n} and {d} can be divided by {g}. Divide them both.",
    "What is {n} ÷ {g}? And what is {d} ÷ {g}?", "Divide the top and the bottom by {g}.", "Use {g}. Divide {n} by {g}. Then divide {d} by {g}.",
  ],

  "step.show": ["{show}", "Watch me. {show}", "Here's how it goes. {show}", "Let me show you. {show}", "Follow along. {show}", "Like this. {show}", "I'll do this part. {show}"],

  "check.right_step": ["Yes! {eq}.", "That's right: {eq}.", "You got it, {eq}.", "Yes, {eq}.", "Exactly! {eq}.", "Nice, {eq}.", "That's it: {eq}."],
  "check.right_step.plain": ["Yes! {Where} is done.", "That's right. {Where} is done.", "Good, {where} is done.", "Yes, that's {where} done.", "Nice! {Where} is done."],
  "check.not_yet": [
    "Not quite. Let's look at {where} again.", "Not yet. Let's check {where} together.", "Hmm, not yet. Let's try {where} again.",
    "That's not it yet. Let's look at {where} once more.", "Not yet. Let's go back to {where}.", "Let's check {where} again together.",
  ],
  "check.equal": [
    "{heard} is the right amount. Let's write it in {form}. Can you simplify it?", "{heard} is equal to the answer. Can you write it in {form}?",
    "Good, {heard} is the same amount. Can you write {heard} in {form}?",
    "You found the right amount: {heard}. Now let's write it in {form}.", "{heard} has the right value. What is {heard} in {form}?",
    "{heard} is the right amount. Let's write it in {form}.",
  ],
  "check.explain": [
    "How did you get {where}?", "Can you tell me how you did {where}?", "Show me how you worked out {where}.", "How did you work out {where}?",
    "Tell me what you did for {where}.", "What did you do in {where}?",
  ],

  "check.thinking": [
    "Tell me what you're thinking.", "Tell me how you thought about it.", "How did you work it out?", "What made you think of it?",
    "Tell me how you did it.", "I'm curious how you figured it out.", "How do you know?",
  ],
  "check.together": [
    "That's okay. Let's check it together.", "It's okay to feel unsure. Let's check it together.",
    "No problem. We can check it together.", "That's fine. Let's check it one part at a time.",
    "That's alright. Let's check it together.",
  ],
  "check.guess": [
    "Lucky guess? Let's check it together.", "A guess is a good start. Let's check it.",
    "Let's see if your guess works. We'll check it together.", "Okay, let's check that guess together.",
    "Guesses can be right! Let's check this one together.",
  ],
  "check.fix": [
    "Your answer is right. One part needs a fix. It should be {eq}.", "The answer is right. But check {where}: {eq}.",
    "You have the right answer. One part is off. It should be {eq}.",
  ],
  "answer.right": [
    "Yes! {expr} = {answer}.", "That's right: {expr} = {answer}.", "You got it! {expr} = {answer}.", "Yes, {expr} = {answer}!",
    "Exactly! {expr} = {answer}.", "That's it: {expr} = {answer}.", "Well done! {expr} = {answer}.",
  ],
  "answer.give": [
    "The answer is {answer}. Please write {answer} on your paper.", "It's {answer}. Can you write {answer} on your paper?",
    "So the answer is {answer}. Please write {answer} on your paper.", "That makes {answer}. Can you write {answer} on your page?",
    "The answer is {answer}. Now write {answer} on your paper.",
  ],
  "answer.parts": [
    "{parts} make {total}.", "Let's put the parts together: {parts} make {total}.", "Here's how the parts fit: {parts} make {total}.",
    "Put them together: {parts} make {total}.", "Look at the parts: {parts}. Together they make {total}.",
    "We have {parts}. Together they make {total}.",
  ],
  "write.answer": [
    "Please write {answer} on your paper.", "Can you write {answer} on your paper?", "Now write {answer} on your page.",
    "Go ahead and write {answer} on your paper.", "Let's put {answer} on your paper.", "Write {answer} on your page, please.",
  ],
  "write.yours": [
    "Please write your answer on your paper.", "Can you write your answer on your page?", "Go ahead and write your answer on your paper.",
    "Now write your answer on your page.", "Let's put your answer on your paper.",
  ],

  "confirm.heard": ["Did you say {heard}?", "I heard {heard}. Is that right?", "Just checking, was that {heard}?", "Was that {heard}?", "So you said {heard}?", "I think I heard {heard}. Is that it?"],
  "confirm.answer": ["Can you say just your final answer?", "Thanks for explaining. What is your final answer on its own?"],
  "confirm.which": ["Did you say {heard} or {other}?", "Was that {heard} or {other}?", "I'm not sure. {heard} or {other}?", "Did I hear {heard}, or was it {other}?", "Was it {heard} or {other}?"],
  "input.other": [
    "You can write your answer on the board instead.", "If it's easier, write your number on the board.", "Try writing it on the board for me.",
    "You can also write it on the board.", "Would you like to write it on the board instead?",
  ],
  "redirect.workbook": ["I help with your Unica workbook. We can pick a question from it."],
  "redirect.decline": ["I can't talk about this. I'm here to help with math."],
  "redirect.back": ["Let's get back to {expr}.", "Back to our question: {expr}.", "Let's keep going with {expr}.", "Now, back to {expr}.", "Let's return to {expr}.", "Okay, back to {expr}."],
  "close.solved": [
    "You worked out {expr} today!", "Great job on {expr} today!", "You solved {expr}. Well done!", "Nice work finishing {expr}!",
    "You did it: {expr} is done!", "Well done on {expr} today!",
  ],
  "close.checked": [
    "We checked your answer for {expr}. Bye for now!", "Your answer for {expr} is checked. See you next time!",
    "Your answer for {expr} is right. Bye for now!", "The answer you gave for {expr} is right. See you next time!",
    "We've checked your answer for {expr}. Goodbye for now!",
  ],
  "close.topic": [
    "This one is hard, and it's okay to stop. Try the easier one on paper, or ask a grown-up to help.",
    "This is a hard one. It's fine to stop here. You can ask a grown-up to try it with you.",
    "This one is hard. It's okay to stop for now. Try the easier one on your paper.",
    "That was a hard one, and stopping is okay. Ask a grown-up to look at it with you.",
    "This question is hard. It's fine to stop. Try the smaller one on paper first.",
  ],
  "close.together": [
    "We worked through {expr} together.", "We finished {expr} together today.", "We got through {expr} together.",
    "Together, we finished {expr}.", "We worked on {expr} together today.",
  ],
  "check.method.down": [
    "You made {b} into {round}. Then you took {diff} away. That works.",
    "You turned {b} into {round} and took {diff} away. That works.",
    "You used {round} for {b}. Then you took {diff} away. Smart!",
    "You added {round} instead of {b}. Then you took {diff} away. That works.",
    "{b} is {diff} less than {round}. So you took {diff} away. That works.",
  ],
  "check.method.up": [
    "You made {b} into {round}. Then you added {diff} back. That works.",
    "You turned {b} into {round} and added {diff} back. That works.",
    "You used {round} for {b}. Then you added {diff} back. Smart!",
    "You added {round} instead of {b}. Then you added {diff} more. That works.",
    "{b} is {diff} more than {round}. So you added {diff} back. That works.",
  ],
  "close.stuck": [
    "This one is hard, and it's okay to stop. Try the easier one on paper, or ask a grown-up for help.",
    "This is a tricky one. It's fine to stop for now. Try the easier one on paper, or ask a grown-up.",
    "That was a hard one, and it's okay to stop. Next, try the easier one on paper, or ask a grown-up.",
    "This one is tough, and stopping is okay. You could try the easier one on paper, or ask a grown-up.",
    "It's okay to stop here. This one is hard. Try the easier one on paper, or ask a grown-up for help.",
  ],
  "repair.sorry": [
    "Oops, I said that wrong. Let me fix it.", "Sorry, I made a mistake there. Here it is again.", "Wait, I mixed that up. Let me say it again.",
    "Oops, my mistake. Let me try again.", "Sorry, that came out wrong. Here's the right way.",
  ],
  "held.hello": ["Hi, I'm Maya, an AI."],
  "held.cannot": ["Sorry, I can't teach this question yet."],
  "held.next": ["Want to pick another question on this page?"],
  ...MISSING_TEMPLATES,
  ...TRIAL_TEMPLATES,
  ...CLAIM_TEMPLATES,
  ...SPOT_TEMPLATES,
  ...CLOCK_TEMPLATES,
  ...MULTIPLE_TEMPLATES,
} as const satisfies Record<string, readonly string[]>;
export type TemplateKey = keyof typeof TEMPLATES;

type Vars = Record<string, string | number>;

const fill = (template: string, vars: Vars) => template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name]));
const usedVars = (key: TemplateKey, vars: Vars): Vars =>
  Object.fromEntries(Object.entries(vars).filter(([name]) => TEMPLATES[key].some((t) => t.includes(`{${name}}`))));
const offer = (line: LineId, key: TemplateKey, vars: Vars, extra: Omit<LineOffer, "line" | "texts" | "key"> = { slots: {} }): LineOffer => ({
  line,
  ...extra,
  key,
  filled: usedVars(key, vars),
  texts: TEMPLATES[key].map((t) => sentence(fill(t, vars))),
});

const PLACE_ORDER: Place[] = ["thousandths", "hundredths", "tenths", "ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];
const UNIT: Record<Place, string> = {
  thousandths: "thousandth", hundredths: "hundredth", tenths: "tenth", ones: "one", tens: "ten", hundreds: "hundred",
  thousands: "thousand", "ten thousands": "ten thousand", "hundred thousands": "hundred thousand", millions: "million",
};
const leftOf = (p: Place) => PLACE_ORDER[PLACE_ORDER.indexOf(p) + 1] ?? p;
const rightOf = (p: Place) => PLACE_ORDER[PLACE_ORDER.indexOf(p) - 1] ?? p;
const listOf = (ns: readonly number[]) => (ns.length <= 1 ? ns.join("") : `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

function whereOf(step: WorkedStep): string {
  switch (step.kind) {
    case "add-column":
    case "subtract-column":
    case "divide-digit":
      return `the ${step.place}`;
    case "multiply-digit":
      return step.row === "ones" ? `the ${step.place}` : `the ${step.place} in the ${step.row} row`;
    case "partial-product":
      return `the ${step.row} row`;
    case "place-point":
      return "the decimal point";
    case "common-denominator":
      return "the denominators";
    case "combine-numerators":
      return "the numerators";
    case "simplify":
      return "the simplest form";
    case "combine-wholes":
      return "the whole numbers";
    case "regroup-fraction":
      return "the new fraction";
    case "borrow-whole":
      return step.from.numerator > 0 ? "the fractions" : "the fraction part";
    case "try-factor":
      return "the missing number";
    case "operate":
      return `${step.left} ${step.op} ${step.right}`;
    case "claim-compare":
      return "the result";
    case "count-on":
      return clockWhere(step);
    case "next-multiple":
    case "shared-multiple":
      return multipleWhere(step)!;
    default:
      return "this step";
  }
}

export const stepEquation = (step: WorkedStep, pkg: OperationPackage): string | null => equationOf(step, pkg, "target");

function equationOf(step: WorkedStep, pkg: OperationPackage, problem: "target" | "example"): string | null {
  const part = partEquation(pkg, step, equationOf);
  if (part !== undefined) return part;
  const op = problem === "target" ? pkg.operation : pkg.easierExample.operation;
  switch (step.kind) {
    case "add-column": {
      const terms = [...step.digits, ...(step.carryIn > 0 ? [step.carryIn] : [])];
      return terms.length > 1 ? `${terms.join(" + ")} = ${step.total}` : null;
    }
    case "subtract-column": {
      if (step.bottom === null) return null;
      const from = step.top - (step.lent ? 1 : 0) + (step.regrouped ? 10 : 0);
      return `${from} − ${step.bottom} = ${from - step.bottom}`;
    }
    case "multiply-digit":
      return step.top === null ? null : `${step.top} × ${step.multiplier}${step.carryIn > 0 ? ` + ${step.carryIn}` : ""} = ${step.total}`;
    case "partial-product":
      return `${rowTop(pkg, problem)} × ${step.multiplier * 10 ** step.zeros} = ${step.value}`;
    case "divide-digit": {
      const by = op.operands[1] as number;
      return `${step.current} ÷ ${by} = ${step.remainder > 0 ? `${step.quotient} R ${step.remainder}` : step.quotient}`;
    }
    case "claim-compare":
      return `${operationText(op)} = ${step.value}`;
    case "result":
      return `${operationText(op)} = ${valueText(step.value)}`;
    case "common-denominator": {
      const changed = changedFractions(step);
      return changed.length > 0 ? changed.map(([from, to]) => `${parts(from)} = ${parts(to)}`).join(" and ") : null;
    }
    case "combine-numerators":
      return `${step.numerators[0]} ${step.op === "add" ? "+" : "−"} ${step.numerators[1]} = ${step.numerator}`;
    case "simplify":
      return `${step.from.numerator} ÷ ${step.divisor} = ${step.to.numerator} and ${step.from.denominator} ÷ ${step.divisor} = ${step.to.denominator}`;
    case "combine-wholes":
      return `${step.wholes[0]} ${step.op === "add" ? "+" : "−"} ${step.wholes[1]} = ${step.total}`;
    case "regroup-fraction":
      return step.rest.numerator > 0 ? `${parts(step.from)} = 1 ${parts(step.rest)}` : `${parts(step.from)} = 1`;
    case "borrow-whole":
      return step.from.numerator > 0 ? `${parts(step.from)} + ${step.from.denominator}/${step.from.denominator} = ${parts(step.to)}` : `1 = ${parts(step.to)}`;
    case "try-factor":
      return trialEquation(step);
    case "next-multiple":
    case "shared-multiple":
      return multipleEquation(step);
    default:
      return null;
  }
}

const parts = ({ numerator, denominator }: FractionParts) => `${numerator}/${denominator}`;

function changedFractions(step: Extract<WorkedStep, { kind: "common-denominator" }>): [FractionParts, FractionParts, number][] {
  return step.from.flatMap((from, i): [FractionParts, FractionParts, number][] => (step.factors[i] > 1 ? [[from, step.to[i], step.factors[i]]] : []));
}

function fractionShow(step: WorkedStep): string | null {
  switch (step.kind) {
    case "common-denominator":
      return changedFractions(step).map(([from, to, factor], i) => (i === 0
        ? `Multiply the numerator and the denominator of ${parts(from)} by ${factor}. ${parts(from)} = ${parts(to)}.`
        : `Multiply ${parts(from)} by ${factor} the same way. ${parts(from)} = ${parts(to)}.`)).join(" ");
    case "combine-numerators": {
      const [a, b] = step.numerators;
      return step.op === "add"
        ? `Add the numerators: ${a} + ${b} = ${step.numerator}. The denominator stays ${step.denominator}.`
        : `Subtract the numerators: ${a} − ${b} = ${step.numerator}. The denominator stays ${step.denominator}.`;
    }
    case "simplify": {
      const { from, divisor: g, to } = step;
      return `Divide the numerator and the denominator by ${g}. ${from.numerator} ÷ ${g} = ${to.numerator}. ${from.denominator} ÷ ${g} = ${to.denominator}.`;
    }
    case "combine-wholes": {
      const [a, b] = step.wholes;
      return step.op === "add" ? `Add the whole numbers: ${a} + ${b} = ${step.total}.` : `Subtract the whole numbers: ${a} − ${b} = ${step.total}.`;
    }
    case "regroup-fraction": {
      const d = step.from.denominator;
      if (step.rest.numerator === 0) return `${parts(step.from)} is 1 whole. Add it to the ${step.whole}.`;
      return `${d}/${d} is 1 whole. Take it out of ${parts(step.from)}. ${parts(step.rest)} is left. Add the 1 whole to the ${step.whole}.`;
    }
    case "borrow-whole": {
      const d = step.from.denominator;
      return step.from.numerator > 0
        ? `Take 1 whole from the ${step.whole}. ${step.left} ${step.left === 1 ? "whole is" : "wholes are"} left. 1 whole is ${d}/${d}. ${parts(step.from)} + ${d}/${d} = ${parts(step.to)}.`
        : `Take 1 whole from the ${step.whole}. ${step.left} ${step.left === 1 ? "whole is" : "wholes are"} left. Change the 1 whole into ${parts(step.to)}.`;
    }
    default:
      return null;
  }
}

const showOf = (step: WorkedStep, pkg: OperationPackage, problem: "target" | "example") =>
  partShow(step) ?? fractionShow(step) ?? (step.kind === "try-factor" && problem === "target" ? showTrial(step) : null)
  ?? clockShow(step, problem === "target" ? pkg.operation : pkg.easierExample.operation)
  ?? claimShow(step, operationText(problem === "target" ? pkg.operation : pkg.easierExample.operation), problem)
  ?? multipleShow(step, problem)
  ?? stepText(step, problem === "target" ? pkg.operation : pkg.easierExample.operation);

function rowTop(pkg: OperationPackage, problem: "target" | "example"): number {
  const op = problem === "target" ? pkg.operation : pkg.easierExample.operation;
  const a = op.operands[0] as number;
  const places = (String(a).split(".")[1] ?? "").length;
  return op.kind === "decimal-multiply" ? Math.round(a * 10 ** places) : a;
}

function stepLines(pkg: OperationPackage, step: WorkedStep, framing: FrameState = "due", compact = false): LineOffer[] {
  const pattern = patternHelp(pkg, step.id, offer);
  if (pattern) return pattern;
  const part = partHelp(pkg, step, stepLines, offer);
  if (part) return part;
  const slots = { step: step.id };
  const where = whereOf(step);
  const clock = clockHelp(pkg, step, offer);
  if (clock) return [offer("step.invite", "step.invite", { where }, { slots, level: 0 }), ...clock];
  const framed = framedLines(pkg.steps);
  const first = !!framed && teachSteps(pkg)[0]?.id === step.id;
  const lead = framed && first ? frameInvite(framed, where, framing) : null;
  const trial = step.kind === "try-factor" ? trialHelp(step) : [];
  const out: LineOffer[] = step.kind === "claim-compare" ? [] : [lead ? offer("step.invite", lead.key, lead.vars, { slots, level: 0 })
    : trial[0] ? trialOffer(trial[0], slots) : offer("step.invite", "step.invite", { where }, { slots, level: 0 })];
  const add = (line: LineId, key: TemplateKey, vars: Vars, level: 1 | 2, board?: string) =>
    out.push(offer(line, key, vars, { slots, level, ...(board ? { board } : {}) }));
  switch (step.kind) {
    case "add-column": {
      const { place, digits, carryIn } = step;
      const terms = [...digits, ...(carryIn > 0 ? [carryIn] : [])];
      const from = carryIn > 0 ? carrySource(pkg, step) : null;
      if (from) out.push(regroupOffer(pkg, from, { step: step.id }), whyOffer(from, { step: step.id }));
      if (terms.length === 1) {
        add("step.point", "point.add.single", { place, term: terms[0] }, 1);
        add("step.operation", "operation.add.single", { place, term: terms[0] }, 2);
      } else {
        const list = listOf(digits);
        add("step.point", carryIn > 0 ? "point.add.carry" : "point.add", { place, list, carry: carryIn }, 1);
        add("step.operation", "operation.add", { place, sum: terms.join(" + ") }, 2, terms.join(" + "));
      }
      break;
    }
    case "subtract-column": {
      const { place, top, bottom, lent, regrouped, write } = step;
      const have = top - (lent ? 1 : 0);
      const from = have + (regrouped ? 10 : 0);
      const vars = { place, have, from, bottom: bottom ?? 0, next: rightOf(place), big: UNIT[leftOf(place)] };
      if (bottom === null) {
        if (have >= 0) add("step.point", "point.subtract.single", vars, 1);
        add("step.operation", write === null ? "operation.subtract.none" : "operation.subtract.single", vars, 2);
        break;
      }
      if (have >= 0) add("step.point", lent ? "point.subtract.lent" : "point.subtract", vars, 1);
      if (regrouped && have >= 0) add("step.regroup", "regroup.subtract", vars, 2);
      const source = pkg.steps.find(s => s.kind === "subtract-column" && s.place === leftOf(place));
      if (regrouped && have >= 0 && source?.kind === "subtract-column") {
        const leftCount = source.top + (source.regrouped ? 10 : 0);
        if (leftCount > 0) add("step.why", "subtract.why", { ...vars, leftCount, leftAfter: leftCount - 1, leftPlace: source.place }, 2);
      }
      if (regrouped && have >= 0) add("step.order", "subtract.order", vars, 1);
      add("step.operation", "operation.subtract", vars, 2, `${from} − ${bottom}`);
      break;
    }
    case "multiply-digit": {
      const { place, top, multiplier: by, carryIn: carry } = step;
      if (top === null) {
        add("step.point", "point.multiply.carry", { carry }, 1);
        add("step.operation", "operation.multiply.last", { carry }, 2);
        break;
      }
      add("step.point", "point.multiply", { place, top, by }, 1);
      const expr = `${top} × ${by}${carry > 0 ? ` + ${carry}` : ""}`;
      add("step.operation", carry > 0 ? "operation.multiply.carry" : "operation.multiply", { top, by, carry }, 2, expr);
      break;
    }
    case "partial-product": {
      const { row, multiplier, zeros } = step;
      const zerosText = `${zeros} ${zeros === 1 ? "zero" : "zeros"}`;
      add("step.point", zeros > 0 ? "point.row.zeros" : "point.row", { row, zeros: zerosText, by: multiplier }, 1);
      const by = multiplier * 10 ** zeros;
      add("step.operation", "operation.row", { row, top: rowTop(pkg, "target"), by }, 2, `${rowTop(pkg, "target")} × ${by}`);
      break;
    }
    case "place-point": {
      const places = `${step.decimals} decimal ${step.decimals === 1 ? "place" : "places"}`;
      add("step.point", "point.point", {}, 1);
      add("step.operation", "operation.point", { places, product: step.product }, 2);
      break;
    }
    case "divide-digit": {
      const by = pkg.operation.operands[1] as number;
      const first = pkg.steps.find((s) => s.kind === "divide-digit")?.id === step.id;
      add("step.point", first ? "point.divide.first" : "point.divide", { digit: step.digit, current: step.current }, 1);
      add("step.operation", "operation.divide", { current: step.current, by }, 2, `${step.current} ÷ ${by}`);
      break;
    }
    case "common-denominator": {
      const [x, y] = step.from;
      const changed = changedFractions(step);
      add("step.point", "point.common", { a: x.denominator, b: y.denominator }, 1);
      const [first, second] = changed.map(([from, , factor]) => ({ from: parts(from), factor }));
      if (first && second) add("step.operation", "operation.common.both", { d: step.denominator, from: first.from, factor: first.factor, from2: second.from, factor2: second.factor }, 2);
      else if (first) add("step.operation", "operation.common", { d: step.denominator, ...first }, 2);
      break;
    }
    case "combine-numerators": {
      const [a, b] = step.numerators;
      const sign = step.op === "add" ? "+" : "−";
      add("step.point", "point.combine", { a, b, d: step.denominator }, 1);
      add("step.operation", step.op === "add" ? "operation.combine.add" : "operation.combine.subtract", { a, b, d: step.denominator }, 2, `${a} ${sign} ${b}`);
      break;
    }
    case "simplify":
      out.push(...simplifyLines(step.from, slots));
      break;
    case "combine-wholes": {
      const [a, b] = step.wholes;
      const borrow = pkg.steps.find((s) => s.kind === "borrow-whole");
      if (borrow?.kind === "borrow-whole") add("step.point", "point.wholes.borrowed", { w: borrow.whole, a, b }, 1);
      else add("step.point", "point.wholes", { a, b }, 1);
      add("step.operation", step.op === "add" ? "operation.wholes.add" : "operation.wholes.subtract", { a, b }, 2, `${a} ${step.op === "add" ? "+" : "−"} ${b}`);
      break;
    }
    case "regroup-fraction": {
      const vars = { n: step.from.numerator, d: step.from.denominator, w: step.whole };
      add("step.point", "point.regroup", vars, 1);
      add("step.operation", step.from.numerator === step.from.denominator ? "operation.regroup.exact" : "operation.regroup", vars, 2);
      break;
    }
    case "borrow-whole": {
      const combine = pkg.steps.find((s) => s.kind === "combine-numerators");
      const b = combine?.kind === "combine-numerators" ? combine.numerators[1] : 0;
      const vars = { w: step.whole, a: step.from.numerator, b, d: step.from.denominator };
      const whole = step.from.numerator === 0;
      add("step.point", whole ? "point.borrow.whole" : "point.borrow", vars, 1);
      add("step.operation", whole ? "operation.borrow.whole" : "operation.borrow", vars, 2);
      break;
    }
    case "try-factor":
      out.push(...trial.slice(1).map((t) => trialOffer(t, slots)));
      break;
    case "next-multiple":
    case "shared-multiple":
      out.push(...multipleHelp(step, offer)!);
      break;
    case "claim-compare":
      out.push(...(claimLines(pkg, offer)?.claimStep(step.id) ?? []));
      break;
    default:
      break;
  }
  const eq = step.kind === "try-factor" ? null : equationOf(step, pkg, "target");
  out.push(offer("step.show", "step.show", { show: showOf(step, pkg, "target") }, { slots, level: 3, ...(eq ? { board: eq } : {}) }));
  if (!first || !framed) return out;
  const why = frameWhy(framed);
  out.push(offer("step.why", why.key, why.vars, { slots, level: 1 }));
  const before = frameLead(framed, framing);
  if (!before) return out;
  return out.map((o) => ((o.level ?? 0) >= 1 && o.line !== "step.why"
    ? { ...o, texts: compact ? [before] : o.texts.map((t) => `${before} ${t}`), ...(compact ? { wordingIds: [`${o.key}#frame`] } : {}) } : o));
}

function simplifyLines(from: FractionParts, slots: Slots): LineOffer[] {
  const g = gcd(from.numerator, from.denominator);
  if (g <= 1) return [];
  const vars = { n: from.numerator, d: from.denominator, g };
  return [offer("step.point", "point.simplify", vars, { slots, level: 1 }), offer("step.operation", "operation.simplify", vars, { slots, level: 2 })];
}

function trialOffer(t: TrialLine, slots: Slots): LineOffer {
  if (t.heard === undefined) return offer(t.line, t.key, t.vars, { slots, level: t.level });
  const s = { ...slots, heard: t.heard };
  return offer(t.line, t.key, t.vars, { slots: s, requires: { answer: "wrong", step: slots.step!, heard: t.heard } });
}

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

function carrySource(pkg: OperationPackage, step: Extract<WorkedStep, { kind: "add-column" }>): Extract<WorkedStep, { kind: "add-column" }> | null {
  const columns = pkg.steps.filter((s): s is Extract<WorkedStep, { kind: "add-column" }> => s.kind === "add-column");
  const before = columns[columns.findIndex((s) => s.id === step.id) - 1];
  return before && before.carryOut > 0 && before.carryOut === step.carryIn ? before : null;
}

function regroupOffer(pkg: OperationPackage, from: Extract<WorkedStep, { kind: "add-column" }>, slots: Slots): LineOffer {
  const to = leftOf(from.place);
  const eq = equationOf(from, pkg, "target") ?? `${from.total}`;
  const vars = {
    eq, total: from.total, carry: from.carryOut, big: from.carryOut === 1 ? UNIT[to] : to, write: from.write,
    small: from.write === 1 ? UNIT[from.place] : from.place, from: from.place, to,
  };
  return offer("step.regroup", "regroup.add", vars, { slots, level: 1, board: eq });
}

function whyOffer(from: Extract<WorkedStep, { kind: "add-column" }>, slots: Slots): LineOffer {
  const to = leftOf(from.place);
  const vars = {
    total: from.total, carry: from.carryOut, big: from.carryOut === 1 ? UNIT[to] : to, unit: UNIT[to], write: from.write,
    small: from.write === 1 ? UNIT[from.place] : from.place, from: from.place, to,
  };
  return offer("step.why", "regroup.why", vars, { slots, level: 1 });
}

function placeParts(value: AnswerValue): { parts: string; total: string } | null {
  const n = value.type === "number" ? value.value : value.type === "remainder" ? value.quotient : null;
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  const total = String(n);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(total);
  if (!match) return null;
  const [, whole, fraction = ""] = match;
  const ones = PLACE_ORDER.indexOf("ones");
  const digits = [
    ...(whole === "0" && fraction !== "" ? [] : [...whole].map((d, i) => [Number(d), PLACE_ORDER[ones + whole.length - 1 - i]] as const)),
    ...[...fraction].map((d, i) => [Number(d), PLACE_ORDER[ones - 1 - i]] as const),
  ];
  if (digits.length < 2 || digits.some(([, place]) => place === undefined)) return null;
  const named = digits.map(([d, place]) => `${d} ${d === 1 ? UNIT[place] : place}`);
  return { parts: `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`, total };
}

const sentencesOf = (text: string) => text.split(/(?<=[.?!])\s+/).map((s) => s.trim()).filter(Boolean);

export function workbookOpening(pkg: OperationPackage): string | null {
  const expr = v2PrintedPrompt(pkg) ?? (pkg.operation.kind === "place-value" ? placeOpeningText(pkg.operation) : questionExpr(pkg));
  return pkg.ref.source === "workbook" ? (patternOf(pkg) ? PATTERN_OPENING : WORKBOOK_OPENING)
    .replace("{page}", String(pkg.ref.page)).replace("{number}", String(pkg.ref.question)).replace("{expr}", expr) : null;
}

export function openingLine(pkg: OperationPackage, workbook?: { page: number; number: number }): string {
  const expr = v2PrintedPrompt(pkg, true) ?? (patternOf(pkg) ? "the pattern" : spokenQuestion(pkg.operation.kind === "place-value" ? placeOpeningText(pkg.operation) : questionExpr(pkg)));
  const template = workbook ? OPENING_LINES.workbook : OPENING_LINES.plain;
  return template.replace("{page}", String(workbook?.page ?? "")).replace("{number}", String(workbook?.number ?? "")).replace("{question}", expr);
}

const SHORT_QUESTION = 24;

export function helloLine(question: string): string {
  const sum = question.replace(/\s*=\s*[?□_]+\s*$/, "").trim();
  return `Hi, I'm Maya, your AI tutor. How would you start ${sum && sum.length <= SHORT_QUESTION && /^[\d\s.,+×÷*/()−–-]+$/.test(sum) ? sum : "this question"}?`;
}

export const isHelloLine = (text: string): boolean => /^Hi, I'm Maya, your AI tutor\. How would you start [\w\s.,+×÷*/()−–-]{1,80}\?$/.test(text);

export const OPENING_LINES = {
  plain: "Hi there! I'm Maya, your AI math helper. We're doing {question} today. What part is confusing, or where do you need help?",
  workbook: "Hi there! I'm Maya, your AI math helper. We're doing page {page}, number {number} today: {question}. What part is confusing, or where do you need help?",
} as const;

const questionExpr = (pkg: OperationPackage) =>
  framedLines(pkg.steps)?.printed ?? evaluateFrame(pkg)?.printed ?? operationText(pkg.operation);

export const WORKBOOK_OPENING = "Hi, I'm Maya, an AI helper. Let's do page {page}, number {number}: {expr}.";

export function packageLines(pkg: OperationPackage): PackageLines {
  const shared = sharedLines(pkg);
  const lines = pkg.operation.kind === "place-value" ? placeValueLines(pkg as Parameters<typeof placeValueLines>[0], shared) : shared;
  return spotLines(pkg, comparisonLines(pkg, lines, offer), shared, offer);
}
export type PackageLines = ReturnType<typeof sharedLines>;

function sharedLines(given: OperationPackage) {
  const pkg = mixedView(withEvaluateExample(given));
  const framed: FramedLines | null = framedLines(pkg.steps);
  const expr = operationText(pkg.operation);
  const asked = patternOf(pkg) ? (patternOf(pkg)!.missing ? "the missing step" : "the pattern") : questionExpr(pkg);
  const solved = framed?.inverse ?? expr;
  const exampleExpr = framedLines(pkg.easierExample.steps)?.printed ?? operationText(pkg.easierExample.operation);
  const frame = topicFrame(pkg.text, pkg.operation);
  const exampleFrame = frame ? topicFrame(pkg.easierExample.text, pkg.easierExample.operation) : null;
  const answer = valueText(pkg.answer.value);
  const steps = teachSteps(pkg);
  const find = (id: string) => steps.find((s) => s.id === id);
  const claim = claimLines(pkg, offer);
  return {
    hello: (): LineOffer[] => [offer("open.hello", "open.hello", {})],
    question: (): LineOffer[] => [
      ...(claim ? (frame ? [offer("question.problem", "question.claim.framed", { frame, expr }, { slots: {}, board: expr })] : claim.question()) : [frame ? offer("question.problem", "question.framed", { frame, expr: asked }, { slots: {}, board: asked }) : offer("question.problem", "question.problem", { expr: asked }, { slots: {}, board: asked })]),
      ...sentencesOf(pkg.text).map((s, i) => offer("question.read", "question.read", { sentence: s }, { slots: { sentence: i } })),
    ],
    assess: (): LineOffer[] => [frame ? offer("assess.ask", "assess.framed", { frame, expr: asked }) : offer("assess.ask", "assess.ask", { expr: asked })],
    exampleIntro: (): LineOffer[] => claim?.exampleIntro() ?? [exampleFrame
      ? offer("example.intro", "example.framed", { frame: exampleFrame, expr: exampleExpr }, { slots: {}, board: exampleExpr })
      : offer("example.intro", patternOf(pkg) ? "pattern.example" : "example.intro", { expr: exampleExpr }, { slots: {}, board: exampleExpr })],
    exampleStep: (id: string): LineOffer[] => {
      const step = pkg.easierExample.steps.find((s) => s.id === id);
      if (!step) return [];
      if (claim && step.kind === "result") return claim.exampleResult(id);
      const show = patternExampleShow(pkg, step) ?? showOf(step, pkg, "example");
      const eq = equationOf(step, pkg, "example");
      return [offer("example.step", step.kind === "result" ? "example.result" : "example.step", { show }, { slots: { step: id }, ...(eq ? { board: eq } : {}) })];
    },
    tryTarget: (): LineOffer[] => [framed
      ? offer("try.target", "try.target.frame", { expr: asked, inverse: framed.inverse }, { slots: {}, board: asked })
      : offer("try.target", patternOf(pkg) ? "pattern.try" : "try.target", { expr: asked }, { slots: {}, board: asked })],
    help: (id: string, framing: FrameState = "due", compact = false): LineOffer[] => {
      if (id === "result" && patternOf(pkg)) return patternHelp(pkg, id, offer)!;
      if (id === "result") return claim?.result() ?? [framed?.trial ? offer("step.invite", TRIAL_RESULT_KEY, {}, { slots: { step: "result" }, level: 0 })
        : offer("step.invite", "invite.result", { expr: solved }, { slots: { step: "result" }, level: 0 })];
      const step = find(id);
      return step ? stepLines(pkg, step, framing, compact) : [];
    },
    regroupOut: (id: string): LineOffer[] => {
      const columns = pkg.steps.filter((s): s is Extract<WorkedStep, { kind: "add-column" }> => s.kind === "add-column");
      const at = columns.findIndex((s) => s.id === id);
      const next = columns[at + 1];
      return at >= 0 && next && carrySource(pkg, next) ? [regroupOffer(pkg, columns[at], { step: id, other: "carry" })] : [];
    },
    rightStep: (id: string): LineOffer[] => {
      const step = find(id);
      if (!step) return [];
      const requires = { answer: "right" as const, step: id };
      if (step.kind === "try-factor") {
        const t = trialRight(step);
        return [offer(t.line, t.key, t.vars, { slots: { step: id }, requires })];
      }
      const eq = equationOf(step, pkg, "target");
      const line = eq
        ? offer("check.right_step", "check.right_step", { eq }, { slots: { step: id }, requires, board: eq })
        : offer("check.right_step", "check.right_step.plain", { Where: capital(whereOf(step)), where: whereOf(step) }, { slots: { step: id }, requires });
      return [claim?.yesNo ? withoutYes(line) : line];
    },
    rightStepShort: (id: string): LineOffer[] => {
      const step = find(id);
      if (!step) return [];
      const line = offer("check.right_step", "check.right_step.plain", { Where: capital(whereOf(step)), where: whereOf(step) }, { slots: { step: id }, requires: { answer: "right", step: id } });
      return [claim?.yesNo ? withoutYes(line) : line];
    },
    notYet: (id: string): LineOffer[] => {
      const trial = id === "result" ? (framed?.trial ?? null) : steps.find((s) => s.id === id && s.kind === "try-factor") ?? null;
      const tries = trial?.kind === "try-factor" && (id !== "result" || trial.value === (pkg.answer.value.type === "number" ? pkg.answer.value.value : null))
        ? trialFeedback(trial).map((t) => trialOffer(t, { step: id })) : [];
      if (id === "result") return [offer("check.not_yet", "check.not_yet", { where: "this answer" }, { slots: { step: id }, requires: { answer: "wrong", step: id } }), ...tries];
      const step = find(id);
      return step ? [offer("check.not_yet", "check.not_yet", { where: whereOf(step) }, { slots: { step: id }, requires: { answer: "wrong", step: id } }), ...tries] : [];
    },
    explain: (): LineOffer[] => steps.filter((s) => !partAt(pkg, s.id)?.inner).map((s) => offer("check.explain", "check.explain", { where: whereOf(s) }, { slots: { step: s.id } })),
    together: (): LineOffer[] => [offer("check.together", "check.together", {})],
    guess: (): LineOffer[] => [offer("check.guess", "check.guess", {})],
    fix: (id: string): LineOffer[] => {
      const step = find(id);
      const eq = step ? equationOf(step, pkg, "target") : null;
      return step && eq ? [offer("check.fix", "check.fix", { eq, where: whereOf(step) }, { slots: { step: id }, requires: { answer: "wrong", step: id }, board: eq })] : [];
    },
    thinking: (): LineOffer[] => [offer("check.thinking", "check.thinking", {})],
    answerRight: (form: AnswerValue = pkg.answer.value): LineOffer[] => {
      if (claim) return claim.answerRight();
      const said = valueText(form);
      return [offer("answer.right", patternOf(pkg) ? "pattern.answer" : "answer.right", { expr: solved, answer: said }, { slots: {}, board: `${solved} = ${said}` })];
    },
    answerGive: (): LineOffer[] => claim?.answerGive() ?? [offer("answer.give", "answer.give", { answer })],
    answerParts: (): LineOffer[] => {
      const parts = claim ? null : placeParts(pkg.answer.value);
      return parts ? [offer("answer.parts", "answer.parts", parts)] : [];
    },
    writeAnswer: (form: AnswerValue = pkg.answer.value): LineOffer[] => claim?.writeAnswer() ?? [offer("write.answer", "write.answer", { answer: valueText(form) })],
    equal: (form: AnswerValue, words: string): LineOffer[] =>
      [offer("check.equal", "check.equal", { heard: valueText(form), form: words }, { slots: { step: "result", heard: valueText(form) }, requires: { answer: "equal", step: "result", heard: valueText(form) } })],
    simplifyOwn: (form: AnswerValue): LineOffer[] =>
      (form.type === "fraction" || form.type === "mixed" ? simplifyLines(form, { step: "result" }) : []),
    writeYours: (): LineOffer[] => claim?.writeYours() ?? [offer("write.yours", "write.yours", {})],
    which: (): LineOffer[] => claim?.which() ?? [],
    honestClose: (): LineOffer[] => claim?.honestClose() ?? [],
    said: (word: string): LineOffer[] => claim?.said(word) ?? [],
    heard: (values: readonly AnswerValue[], pairs: readonly [AnswerValue, AnswerValue][]): LineOffer[] => [
      ...unique(values.map(valueText)).map((heard) => offer("confirm.heard", "confirm.heard", { heard }, { slots: { heard } })),
      ...unique(pairs.map(([a, b]) => `${valueText(a)}\n${valueText(b)}`)).map((p) => {
        const [heard, other] = p.split("\n");
        return offer("confirm.which", "confirm.which", { heard, other }, { slots: { heard, other } });
      }),
    ],
    answerOnly: (): LineOffer[] => [offer("confirm.answer", "confirm.answer", {})],
    otherInput: (): LineOffer[] => [offer("input.other", "input.other", {})],
    redirect: (): LineOffer[] => [offer("redirect.back", "redirect.back", { expr: asked })],
    workbook: (): LineOffer[] => [offer("redirect.workbook", "redirect.workbook", {})],
    decline: (): LineOffer[] => [offer("redirect.decline", "redirect.decline", {})],
    patternClose: (): LineOffer[] => patternClose(pkg, offer),
    patternTop: (id: string): number | null => patternTopHint(pkg, id, offer),
    closeSolved: (by: "child" | "maya", workObserved = true): LineOffer[] => [by === "child" ? offer("close.solved", workObserved ? "close.solved" : "close.checked", { expr: asked }) : offer("close.together", "close.together", { expr: asked })],
    closeHonest: (): LineOffer[] => (topicQuestion(pkg.text, pkg.operation) ? [offer("close.honest", "close.topic", {})] : []),
    closeUnsolved: (): LineOffer[] => {
      const own = patternClose(pkg, offer);
      if (own.length > 0) return own;
      const topic = topicQuestion(pkg.text, pkg.operation) ? [offer("close.honest", "close.topic", {})] : [];
      return topic.length > 0 ? topic : claim?.honestClose() ?? [];
    },
    closeStuck: (): LineOffer[] => [offer("close.stuck", "close.stuck", {})],
    closeGiven: (): LineOffer[] => {
      const o = offer("close.together", "close.together", { expr: asked });
      const keep = TEMPLATES["close.together"].map((t, i) => (t === "We worked on {expr} together today." ? i : -1)).filter((i) => i >= 0);
      return [{ ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => `${o.key}#${i}`) }];
    },
    method: (): LineOffer[] => compensations(pkg).map((m) => offer("check.method", m.up ? "check.method.up" : "check.method.down", { b: m.b, round: m.round, diff: m.diff }, { slots: { heard: String(m.round) } })),
    repair: (): LineOffer[] => [offer("repair.sorry", "repair.sorry", {})],
    stepIds: steps.map((s) => s.id),
  };
}

const unique = (xs: string[]) => [...new Set(xs)];

function withoutYes(o: LineOffer): LineOffer {
  const keep = o.texts.map((_, i) => i).filter((i) => !/^yes\b/i.test(o.texts[i]));
  return { ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) };
}

export function compensations(pkg: OperationPackage): { b: number; round: number; diff: number; up: boolean }[] {
  const op = pkg.operation;
  if (op.kind !== "add" || op.operands.length !== 2 || !op.operands.every((n) => typeof n === "number" && Number.isInteger(n) && n > 10)) return [];
  return (op.operands as number[]).flatMap((b) => {
    const round = Math.round(b / 10) * 10;
    return round === b ? [] : [{ b, round, diff: Math.abs(round - b), up: round < b }];
  });
}

export function findOffer(offers: readonly LineOffer[], choice: LineChoice): LineOffer | null {
  const want = choice.slots ?? {};
  const same = (a: Slots, b: Slots) =>
    a.step === b.step && a.sentence === b.sentence && a.heard === b.heard && a.other === b.other;
  return offers.find((o) => o.line === choice.line && same(o.slots, normalSlots(want))) ?? null;
}

export function normalSlots(raw: Slots | Record<string, unknown>): Slots {
  const r = raw as Record<string, unknown>;
  const out: Slots = {};
  if (typeof r.step === "string") out.step = r.step;
  if (typeof r.sentence === "number") out.sentence = r.sentence;
  if (typeof r.heard === "string") out.heard = r.heard;
  if (typeof r.other === "string") out.other = r.other;
  return out;
}

export function allLineTexts(given: OperationPackage, heardValues: readonly AnswerValue[] = []): string[] {
  const pkg = claimView(spotView(mixedView(withEvaluateExample(given))));
  const l = packageLines(pkg);
  const heard = [...new Map(heardValues.map((v) => [valueText(v), v])).values()];
  const equalForms = heard.filter((v) => (v.type === "fraction" || v.type === "mixed") && equivalent(v, pkg.answer.value) && !sameValue(v, pkg.answer.value));
  const offers = [
    ...equalForms.flatMap((v) => [...l.answerRight(v), ...l.writeAnswer(v), ...l.equal(v, simplestWords(pkg)), ...l.simplifyOwn(v)]),
    ...l.hello(), ...l.question(), ...l.assess(), ...l.exampleIntro(), ...pkg.easierExample.steps.flatMap((s) => l.exampleStep(s.id)),
    ...l.tryTarget(), ...l.stepIds.flatMap((id) => [...l.help(id, "due"), ...l.help(id, "heard"), ...l.help(id, "done"), ...l.help(id, "due", true), ...l.help(id, "heard", true), ...l.regroupOut(id), ...l.rightStep(id), ...l.notYet(id)]), ...l.help("result"), ...l.notYet("result"), ...l.explain(),
    ...l.thinking(), ...l.answerRight(), ...l.answerGive(), ...l.answerParts(), ...l.writeAnswer(), ...l.writeYours(), ...l.heard(heard, heard.flatMap((a) => heard.map((b) => [a, b] as [AnswerValue, AnswerValue]))),
    ...l.answerOnly(), ...l.otherInput(), ...l.redirect(), ...l.workbook(), ...l.decline(), ...l.closeSolved("child"), ...l.closeSolved("child", false), ...l.closeSolved("maya"), ...l.closeHonest(), ...l.closeUnsolved(), ...l.closeStuck(), ...l.closeGiven(), ...l.method(), ...l.repair(),
    ...l.together(), ...l.guess(), ...l.stepIds.flatMap(l.fix), ...l.patternClose(), ...(pkg.steps.some((st) => st.kind === "claim-compare") ? l.stepIds.flatMap((id) => l.rightStepShort(id)) : []), ...l.which(), ...l.honestClose(), ...(pkg.item?.regions.flatMap((r) => (r.kind === "choice" ? r.choices : [])) ?? []).flatMap(l.said),
  ];
  const extra = [...fixedOffers(), ...areaOffers(pkg), ...heldOffers(true)];
  const fixed = comparisonOf(pkg) ? ENGLISH_ONLY_LINES : [];
  return [...new Set([...[...offers, ...offers.map(spokenOffer), ...extra].flatMap((o) => o.texts.map(sentence)), ...fixed])];
}

export function heldOffers(hello: boolean): LineOffer[] {
  return [...(hello ? [offer("held.hello", "held.hello", {})] : []), offer("held.cannot", "held.cannot", {}), offer("held.next", "held.next", {})];
}

export function heldSentences(hello: boolean): string[] {
  return heldOffers(hello).map((o) => o.texts[0]);
}

export function fixedOffers(): LineOffer[] {
  return [offer("about.ai", "about.ai", {}), offer("about.no_secret", "about.no_secret", {}), offer("shorter.prompt", "shorter.prompt", {})];
}

export function areaOffers(pkg: OperationPackage): LineOffer[] {
  const units: Record<string, string> = { "mm²": "square millimetres", "cm²": "square centimetres", "m²": "square metres", "km²": "square kilometres" };
  const unit = units[pkg.answer.unit ?? ""];
  return unit ? [offer("answer.area", "answer.area", { answer: valueText(pkg.answer.value), unit })] : [];
}

export function spokenOffer(o: LineOffer): LineOffer {
  if (o.line === "input.other") return offer("input.other", "input.spoken", {});
  const keep = o.texts.map((_, i) => i).filter((i) => !/\b(?:look|watch|see|show me|follow along|find|bring down|write|put|on top|below|underneath|at the bottom|circle|circled|color|colored|chart)\b/i.test(o.texts[i]));
  if (keep.length) return { ...o, texts: keep.map((i) => o.texts[i]), wordingIds: keep.map((i) => `${o.key}#${i}`) };
  if (o.board) return { ...o, texts: [`${o.board}.`], wordingIds: [`spoken:${o.key}:${o.slots.step ?? ""}#0`] };
  const safe = o.texts.map((_, i) => i).filter((i) => !/\b(?:board|look|watch|see|show me|follow along)\b/i.test(o.texts[i]));
  return { ...o, texts: safe.map((i) => o.texts[i]), wordingIds: safe.map((i) => `${o.key}#${i}`) };
}
