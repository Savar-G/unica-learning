import type { Command } from "@/lib/board";
import { workedSteps, type OperationPackage } from "@/lib/question-package";
import { EXCHANGE_OBJECT, SHARE_OBJECT, type ExchangeAmounts, type ExchangeFacts, type ExchangeTarget } from "./checked-exchange";
import type { TransferOperands } from "./transfer";
export { divisionStartLine, divisionShareLine, divisionDemoWords, divisionPromptWords, divisionWords } from "./division-words";
export { DIVISION_DEMO_REQUEST, DIVISION_CHILD_REQUEST, DIVISION_START, DIVISION_HELP, DIVISION_KNOWS_EXCHANGE, DIVISION_REPEAT, divisionMisconception, divisionReason, divisionBecauseAnswer, divisionWorkTalk } from "./division-reads";
import { divisionDemoWords, divisionPromptWords, divisionWords } from "./division-words";
import { DIVISION_START, DIVISION_HELP, DIVISION_KNOWS_EXCHANGE, DIVISION_REPEAT } from "./division-reads";

export interface DivisionFacts {
  dividend: number;
  divisor: number;
  quotient: number;
  tens: number;
  ones: number;
  tensPerGroup: number;
  sharedTens: number;
  remainingTens: number;
  onesAfterExchange: number;
  onesPerGroup: number;
  example: boolean;
}

export type DivisionStep =
  | "div_check_place"
  | "div_check_share"
  | "div_check_exchange"
  | "div_independent"
  | "div_place_gap"
  | "div_guide_share"
  | "div_guide_exchange"
  | "div_drop_remainder"
  | "div_ten_as_one"
  | "div_wrong_op"
  | "div_connect_share"
  | "div_connect_exchange"
  | "div_ones"
  | "div_combine"
  | "div_explain"
  | "div_correct"
  | "offer"
  | "decline"
  | "transfer"
  | "transfer_retry"
  | "transfer_correct";

export type DivisionSkill =
  | "identify_tens"
  | "share_tens"
  | "explain_exchange"
  | "perform_share"
  | "perform_exchange"
  | "share_ones"
  | "quotient"
  | "division_misconception";

export interface DivisionInstruction {
  step: DivisionStep;
  usePlaceValueTerms?: true;
  transfer?: TransferOperands;
  /** True when `div_guide_exchange` immediately follows a completed share-tens action in the same response. */
  fromShare?: true;
  /** Which board action (if any) this step offers to the child. */
  offerAction?: "share" | "exchange";
}

export type DivisionMisconception = "drop_remainder" | "ten_as_one" | "wrong_op";

/** Related questions with no remaining ten (same structure as 84 ÷ 4). */
const NO_EXCHANGE_CANDIDATES: readonly TransferOperands[] = [
  [69, 3], [48, 2], [86, 2], [68, 2], [88, 4], [63, 3], [84, 4],
];

/** Related questions with 1 remaining ten exchanged into 10 ones (same structure as 96 ÷ 4). */
const EXCHANGE_CANDIDATES: readonly TransferOperands[] = [
  [75, 3], [56, 4], [92, 4], [52, 4], [65, 5], [78, 3], [72, 3], [96, 4],
];

export function divisionFacts(dividend: number, divisor: number, example: boolean): DivisionFacts | null {
  if (!Number.isInteger(dividend) || dividend < 10 || dividend > 99) return null;
  if (!Number.isInteger(divisor) || divisor < 2 || divisor > 9) return null;
  if (dividend % divisor !== 0) return null;
  const tens = Math.floor(dividend / 10);
  const ones = dividend % 10;
  if (tens < divisor) return null;
  const tensPerGroup = Math.floor(tens / divisor);
  const sharedTens = tensPerGroup * divisor;
  const remainingTens = tens - sharedTens;
  if (remainingTens !== 0 && remainingTens !== 1) return null;
  const onesAfterExchange = ones + remainingTens * 10;
  if (onesAfterExchange > 19 || onesAfterExchange % divisor !== 0) return null;
  const onesPerGroup = onesAfterExchange / divisor;
  const quotient = tensPerGroup * 10 + onesPerGroup;
  if (
    10 * tens + ones !== dividend ||
    sharedTens + remainingTens !== tens ||
    10 * sharedTens + onesAfterExchange !== dividend ||
    divisor * quotient !== dividend ||
    dividend / divisor !== quotient
  ) return null;
  return {
    dividend, divisor, quotient, tens, ones,
    tensPerGroup, sharedTens, remainingTens, onesAfterExchange, onesPerGroup, example,
  };
}

export function toExchangeFacts(facts: DivisionFacts): ExchangeFacts {
  return {
    value: facts.dividend,
    divisor: facts.divisor,
    before: { tens: facts.tens, ones: facts.ones },
    after: { tens: facts.sharedTens, ones: facts.onesAfterExchange },
    example: facts.example,
  };
}

export function divisionFactsFromExchange(facts: ExchangeFacts): DivisionFacts | null {
  return facts.divisor === undefined ? null : divisionFacts(facts.value, facts.divisor, facts.example);
}

export function supportsCheckedDivision(pkg: OperationPackage): boolean {
  if (pkg.operation.kind !== "divide" || pkg.answer.value.type !== "number" || pkg.answer.unit !== null) return false;
  const [dividend, divisor] = pkg.operation.operands;
  const facts = divisionFacts(dividend, divisor, false);
  return facts !== null && pkg.answer.value.value === facts.quotient;
}

export function divisionTransferPackage(pkg: OperationPackage, [dividend, divisor]: TransferOperands): OperationPackage {
  const operation = { kind: "divide" as const, operands: [dividend, divisor] as [number, number] };
  return {
    ...pkg,
    id: `${pkg.id}:transfer`,
    text: `${dividend} ÷ ${divisor} = ?`,
    answer: { value: { type: "number", value: dividend / divisor }, accepted: [], unit: null },
    operation,
    steps: workedSteps(operation),
    wrongAnswers: [],
  };
}

export function chooseDivisionTransfer(
  original: TransferOperands,
  worked: readonly number[],
  disclosed: (operands: TransferOperands) => boolean,
): TransferOperands | null {
  const orig = divisionFacts(original[0], original[1], false);
  if (!orig) return null;
  const list = orig.remainingTens === 1 ? EXCHANGE_CANDIDATES : NO_EXCHANGE_CANDIDATES;
  return list.find((candidate) =>
    candidate[0] !== original[0] &&
    candidate[0] / candidate[1] !== orig.quotient &&
    !worked.includes(candidate[0]) &&
    !disclosed(candidate),
  ) ?? null;
}

export function readDivisionTransferOperands(value: unknown): TransferOperands | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [dividend, divisor] = value;
  return [...NO_EXCHANGE_CANDIDATES, ...EXCHANGE_CANDIDATES].some(
    (candidate) => candidate[0] === dividend && candidate[1] === divisor,
  ) ? [dividend, divisor] : null;
}

export function divisionTransferBoard([dividend, divisor]: TransferOperands): Command[] {
  return [
    { op: "clear", scope: "maya_objects" },
    { op: "write", id: "transfer-question", text: `${dividend} ÷ ${divisor} = ?`, place: { region: "main" } },
  ];
}

export function divisionExampleCandidates(needsExchange: boolean): readonly TransferOperands[] {
  return needsExchange ? [[96, 4], [75, 3], [56, 4], [92, 4]] : [[84, 4], [69, 3], [48, 2], [86, 2]];
}

export const groups = ({ tens, ones }: ExchangeAmounts) =>
  `${tens} ${tens === 1 ? "ten" : "tens"} and ${ones} ${ones === 1 ? "one" : "ones"}`;

export const unit = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;

export function divisionCommands(action: "show" | "share" | "exchange", facts: DivisionFacts): Command[] {
  if (action === "show") {
    return [
      { op: "model", id: SHARE_OBJECT, model: { kind: "base_ten", hundreds: 0, tens: facts.tens, ones: facts.ones }, place: { region: "main" } },
      { op: "write", id: "division-share-notation", text: `${facts.dividend} = ${facts.tens * 10} + ${facts.ones}`, place: { below: SHARE_OBJECT } },
      { op: "focus", target: { objectId: SHARE_OBJECT, part: "piece", piece: "tens" } },
    ];
  }
  if (action === "share") {
    if (facts.remainingTens === 0) {
      return [
        { op: "remove", objectId: "division-share-notation" },
        { op: "remove", objectId: SHARE_OBJECT },
        { op: "model", id: "division-shared", model: { kind: "base_ten", hundreds: 0, tens: facts.tens, ones: facts.ones, tenGroups: facts.divisor }, place: { region: "main" } },
        { op: "write", id: "division-shared-notation", text: `${facts.dividend} = ${facts.divisor} × ${facts.tensPerGroup * 10} + ${facts.ones}`, place: { below: "division-shared" } },
        { op: "division", id: "division-written", dividend: String(facts.dividend), divisor: String(facts.divisor), place: { rightOf: "division-shared" } },
        { op: "put", target: { objectId: "division-written", part: "cell", rowId: "quotient", column: "tens" }, value: String(facts.tensPerGroup) },
        { op: "put", target: { objectId: "division-written", part: "row", rowId: "product1" }, value: String(facts.sharedTens) },
        { op: "put", target: { objectId: "division-written", part: "row", rowId: "difference1" }, value: "0" },
        { op: "put", target: { objectId: "division-written", part: "row", rowId: "bring2" }, value: String(facts.ones) },
      ];
    }
    return [
      { op: "remove", objectId: "division-share-notation" },
      { op: "remove", objectId: SHARE_OBJECT },
      { op: "model", id: EXCHANGE_OBJECT, model: { kind: "base_ten", hundreds: 0, tens: facts.tens, ones: facts.ones, tenGroups: facts.divisor }, place: { region: "main" } },
      { op: "write", id: "exchange-before-notation", text: `${facts.dividend} = ${facts.sharedTens * 10} + 10 + ${facts.ones}`, place: { below: EXCHANGE_OBJECT } },
      { op: "focus", target: { objectId: EXCHANGE_OBJECT, part: "piece", piece: `ten-${facts.tens}` } },
      { op: "division", id: "division-written", dividend: String(facts.dividend), divisor: String(facts.divisor), place: { rightOf: EXCHANGE_OBJECT } },
      { op: "put", target: { objectId: "division-written", part: "cell", rowId: "quotient", column: "tens" }, value: String(facts.tensPerGroup) },
      { op: "put", target: { objectId: "division-written", part: "row", rowId: "product1" }, value: String(facts.sharedTens) },
      { op: "put", target: { objectId: "division-written", part: "row", rowId: "difference1" }, value: "1" },
    ];
  }
  return [
    { op: "remove", objectId: "exchange-before-notation" },
    { op: "remove", objectId: EXCHANGE_OBJECT },
    { op: "model", id: "exchange-after", model: { kind: "base_ten", hundreds: 0, tens: facts.sharedTens, ones: facts.onesAfterExchange, tenGroups: facts.divisor }, place: { region: "main" } },
    { op: "write", id: "exchange-after-notation", text: `${facts.dividend} = ${facts.sharedTens * 10} + ${facts.onesAfterExchange}`, place: { below: "exchange-after" } },
    { op: "put", target: { objectId: "division-written", part: "row", rowId: "bring2" }, value: String(facts.ones) },
  ];
}

/**
 * #1155 review: the values a child sees from division board commands, as text for the answer check. Structural fields
 * (ids, model kind, places) are left out: "base_ten" is not a visible "ten".
 */
export function divisionShownTexts(commands: readonly Command[]): string[] {
  return commands.flatMap((cmd): string[] => {
    if (cmd.op === "write") return [cmd.text];
    if (cmd.op === "put") return cmd.value === undefined ? [] : [cmd.value];
    if (cmd.op === "division") return [`${cmd.dividend} ÷ ${cmd.divisor}`];
    if (cmd.op === "model" && cmd.model.kind === "base_ten") {
      const { hundreds, tens, ones } = cmd.model as { hundreds: number; tens: number; ones: number };
      return [String(100 * hundreds + 10 * tens + ones)];
    }
    return [];
  });
}

export function divisionOffersAction(instruction: DivisionInstruction | undefined): "share" | "exchange" | null {
  if (!instruction) return null;
  if (instruction.offerAction) return instruction.offerAction;
  if (instruction.step === "div_place_gap" || instruction.step === "div_guide_share") return "share";
  if (instruction.step === "div_guide_exchange") return "exchange";
  return null;
}

export function divisionHelpLevel(step: DivisionStep | undefined, hasPrompt: boolean, transfer: boolean): "hinted" | "demonstrated" | undefined {
  if (transfer && (step === "div_check_share" || step === "div_check_exchange" || step === "div_combine")) return "hinted";
  if (step === "div_connect_share" || step === "div_connect_exchange" || (!step && !hasPrompt)) return "demonstrated";
  if (hasPrompt || step === "div_ones" || step === "div_drop_remainder" || step === "div_ten_as_one" || step === "div_wrong_op" || step === "div_guide_exchange") return "hinted";
  return undefined;
}

export interface DivisionTurnReads {
  text: string;
  body: string | null;
  previousStep: DivisionStep | undefined;
  previousWasDemo: boolean;
  previousWasExample: boolean;
  previousDemonstrated: boolean;
  shared: boolean;
  exchanged: boolean;
  misconception: DivisionMisconception | null;
  rightWhole: boolean;
  saysWhole: boolean;
  wrongWhole: boolean;
  tensCount: number | null;
  onesCount: number | null;
  heardTens: boolean;
  heardOnes: boolean;
  reason: "valid" | "unclear" | null;
}

export interface DivisionChoiceResult {
  step: DivisionStep;
  offerAction?: "share" | "exchange";
  observation?: [DivisionSkill, "correct" | "incorrect"];
}

export function divisionChoice(r: DivisionTurnReads, facts: DivisionFacts): DivisionChoiceResult | undefined {
  const stuck = DIVISION_START.test(r.text) || DIVISION_HELP.test(r.text);
  const step = r.previousStep;

  if (r.misconception) {
    const nextAction = !r.shared ? "share" as const : facts.remainingTens === 1 && !r.exchanged ? "exchange" as const : undefined;
    if (r.misconception === "wrong_op") {
      return {
        step: "div_wrong_op",
        ...(nextAction ? { offerAction: nextAction } : {}),
        observation: ["division_misconception", "incorrect"],
      };
    }
    return {
      step: r.misconception === "ten_as_one" ? "div_ten_as_one" : "div_drop_remainder",
      ...(nextAction ? { offerAction: nextAction } : {}),
      observation: ["division_misconception", "incorrect"],
    };
  }

  if (step && DIVISION_REPEAT.test(r.text)) {
    if (step === "div_connect_share" || step === "div_connect_exchange") {
      if (r.previousDemonstrated) return { step };
    } else if (step !== "div_correct" && step !== "offer") {
      const offer = divisionOffersAction({ step });
      return { step, ...(offer ? { offerAction: offer } : {}) };
    }
  }

  const stepQuestion =
    step === "div_check_place" ||
    step === "div_check_share" ||
    step === "div_check_exchange" ||
    step === "div_ones" ||
    ((step === "div_connect_share" || step === "div_connect_exchange") && !r.previousWasExample);

  if (step === "div_explain") {
    if (r.reason === "valid") return { step: "div_correct", observation: ["quotient", "correct"] };
    if (stuck) return r.shared ? { step: "div_ones" } : { step: "div_guide_share", offerAction: "share" };
    return { step: "div_explain" };
  }

  if (r.rightWhole && (!stepQuestion || r.saysWhole)) {
    return r.reason === "unclear" ? { step: "div_explain" } : { step: "div_correct", observation: ["quotient", "correct"] };
  }

  if (step === "div_check_place") {
    if (r.tensCount === facts.tens) return { step: "div_check_share", observation: ["identify_tens", "correct"] };
    if (r.tensCount !== null) return { step: "div_place_gap", offerAction: "share", observation: ["identify_tens", "incorrect"] };
    if (stuck) return { step: "div_place_gap", offerAction: "share" };
  }

  if (step === "div_check_share") {
    if (r.tensCount === facts.tensPerGroup || r.heardTens) {
      return {
        step: facts.remainingTens === 1 ? "div_check_exchange" : "div_independent",
        observation: ["share_tens", "correct"],
      };
    }
    if (r.tensCount !== null) return { step: "div_guide_share", offerAction: "share", observation: ["share_tens", "incorrect"] };
    if (stuck) return { step: "div_guide_share", offerAction: "share" };
  }

  if (step === "div_check_exchange") {
    if (r.body && DIVISION_KNOWS_EXCHANGE.test(r.body)) {
      return { step: "div_independent", observation: ["explain_exchange", "correct"] };
    }
    if (stuck || r.onesCount !== null) {
      return {
        step: r.shared ? "div_guide_exchange" : "div_guide_share",
        offerAction: r.shared ? "exchange" : "share",
        ...(r.onesCount !== null ? { observation: ["explain_exchange", "incorrect"] as [DivisionSkill, "incorrect"] } : {}),
      };
    }
  }

  if (step === "div_independent" && stuck) {
    return { step: "div_guide_share", offerAction: "share" };
  }

  if (r.previousWasDemo && r.previousDemonstrated && !r.previousWasExample) {
    if (r.onesCount === facts.onesPerGroup || r.heardOnes) {
      return { step: "div_combine", observation: ["share_ones", "correct"] };
    }
    if (r.onesCount !== null) return { step: "div_ones", observation: ["share_ones", "incorrect"] };
  }

  if (
    ((step === "div_connect_share" || step === "div_connect_exchange") && !r.previousWasExample) ||
    step === "div_ones" ||
    ((step === "div_drop_remainder" || step === "div_ten_as_one") && (facts.remainingTens === 0 || r.exchanged))
  ) {
    if (r.onesCount === facts.onesPerGroup || r.heardOnes) {
      return { step: "div_combine", observation: ["share_ones", "correct"] };
    }
    if (r.onesCount !== null) {
      // Catch 1 + ones = 7 when child just answers "7 ones" or "7" on 96 ÷ 4
      if (facts.remainingTens === 1 && r.onesCount === facts.ones + 1) {
        return { step: "div_ten_as_one", observation: ["division_misconception", "incorrect"] };
      }
      return { step: "div_ones", observation: ["share_ones", "incorrect"] };
    }
    if (stuck) return { step: "div_ones" };
  }

  if (step === "div_combine") {
    if (r.wrongWhole) return { step: "div_combine", observation: ["quotient", "incorrect"] };
    if (stuck) return { step: "div_combine" };
  }

  if (!step && !r.previousWasDemo && DIVISION_START.test(r.text)) {
    return { step: "div_check_place" };
  }
  return undefined;
}

export interface DivisionRelatedReads {
  previous: string;
  misconception: DivisionMisconception | null;
  repeat: boolean;
  asksDemo: boolean;
  knowsExchange: boolean;
  stuck: boolean;
  rightWhole: boolean;
  saysWhole: boolean;
  wrongWhole: boolean;
  tens: number | null;
  ones: number | null;
  heardTens: boolean;
  heardOnes: boolean;
  reason: "valid" | "unclear" | null;
}

export function divisionRelatedChoice(
  r: DivisionRelatedReads,
  facts: DivisionFacts,
): { step: DivisionStep; observation?: [DivisionSkill, "correct" | "incorrect"] } {
  const again: DivisionStep = r.previous === "transfer" || r.previous === "transfer_retry" ? "transfer_retry" : r.previous as DivisionStep;
  if (r.misconception === "ten_as_one") return { step: "div_ten_as_one", observation: ["division_misconception", "incorrect"] };
  if (r.misconception === "drop_remainder") return { step: "div_drop_remainder", observation: ["division_misconception", "incorrect"] };
  if (r.misconception === "wrong_op") return { step: "div_check_share", observation: ["division_misconception", "incorrect"] };
  if (r.repeat) return { step: again };
  if (r.asksDemo) return { step: facts.remainingTens === 1 ? "div_connect_exchange" : "div_connect_share" };

  if (r.previous === "div_explain") {
    if (r.reason === "valid") return { step: "transfer_correct", observation: ["quotient", "correct"] };
    if (r.stuck) return { step: "div_ones" };
    return { step: "div_explain" };
  }
  const stepQuestion = ["div_check_share", "div_check_exchange", "div_connect_share", "div_connect_exchange", "div_ones", "div_drop_remainder", "div_ten_as_one"].includes(r.previous);
  if (r.rightWhole && (!stepQuestion || r.saysWhole)) {
    return r.reason === "unclear" ? { step: "div_explain" } : { step: "transfer_correct", observation: ["quotient", "correct"] };
  }
  if (r.previous === "div_check_share") {
    if (r.tens === facts.tensPerGroup || r.heardTens) {
      return {
        step: facts.remainingTens === 1 ? "div_check_exchange" : "div_ones",
        observation: ["share_tens", "correct"],
      };
    }
    if (r.tens !== null) return { step: "div_check_share", observation: ["share_tens", "incorrect"] };
    if (r.stuck) return { step: facts.remainingTens === 1 ? "div_connect_exchange" : "div_connect_share" };
  }
  if (r.previous === "div_check_exchange") {
    if (r.knowsExchange) return { step: "div_ones", observation: ["explain_exchange", "correct"] };
    if (r.stuck) return { step: "div_connect_exchange" };
  }
  if (["div_connect_share", "div_connect_exchange", "div_ones", "div_drop_remainder", "div_ten_as_one"].includes(r.previous)) {
    if (r.ones === facts.onesPerGroup || r.heardOnes) return { step: "div_combine", observation: ["share_ones", "correct"] };
    if (r.ones !== null) return { step: "div_ones", observation: ["share_ones", "incorrect"] };
    if (r.stuck) return { step: "div_ones" };
  }
  if (r.previous === "div_combine" && r.wrongWhole) return { step: "div_combine", observation: ["quotient", "incorrect"] };
  if (again === "transfer_retry" && (r.wrongWhole || r.stuck)) {
    return {
      step: "div_check_share",
      ...(r.wrongWhole ? { observation: ["quotient", "incorrect"] as [DivisionSkill, "incorrect"] } : {}),
    };
  }
  return { step: again };
}

type DivisionBoardAction = "show" | "share" | "exchange" | "question";

/** The board batches a validated division proposal sends, in order. */
export function divisionOutputBoards(
  proposal: Record<string, unknown>,
  child: ExchangeTarget | null,
): { kind: DivisionBoardAction; commands: Command[] }[] {
  const facts = divisionFacts(proposal.value as number, proposal.divisor as number, proposal.example as boolean)!;
  const instruction = proposal.instruction as DivisionInstruction | undefined;
  const board = (kind: Exclude<DivisionBoardAction, "question">) => ({ kind, commands: divisionCommands(kind, facts) });
  if (child) return [board(child.objectId === SHARE_OBJECT ? "share" : "exchange")];
  if (instruction !== undefined || proposal.prompt === true) {
    if (!proposal.show) return [];
    const related = instruction?.transfer === undefined ? null : readDivisionTransferOperands(instruction.transfer);
    return related ? [{ kind: "question", commands: divisionTransferBoard(related) }] : [board("show")];
  }
  return [
    ...(proposal.show ? [board("show")] : []),
    ...(proposal.shared === true ? [] : [board("share")]),
    ...(facts.remainingTens > 0 ? [board("exchange")] : []),
  ];
}

/** Validates a division proposal against the words and batch count it can send. */
export function checkDivisionOutput(
  proposal: Record<string, unknown>,
  output: { act?: unknown; say?: unknown; board?: unknown },
  readTarget: (v: unknown) => ExchangeTarget | null,
): boolean {
  if (typeof proposal.value !== "number" || typeof proposal.divisor !== "number" ||
    typeof proposal.example !== "boolean" || typeof proposal.show !== "boolean") return false;
  const facts = divisionFacts(proposal.value, proposal.divisor, proposal.example);
  if (!facts || !Array.isArray(output.say) || output.say.length !== 1 || !Array.isArray(output.board)) return false;
  const step = typeof proposal.instruction === "object" && proposal.instruction !== null
    ? (proposal.instruction as DivisionInstruction).step
    : undefined;
  const closes = step === "decline" || step === "transfer_correct";
  if (output.act !== (closes ? "close" : "guide")) return false;
  const shared = proposal.shared === true;
  if (proposal.instruction !== undefined) {
    const words = divisionWords(facts, proposal.instruction, proposal.show, shared);
    const child = readTarget(proposal.childAction);
    const expectedBoards = child ? 1 : proposal.show ? 1 : 0;
    return !!words && output.say[0] === words.join(" ") && output.board.length === expectedBoards;
  }
  if (proposal.prompt === true) {
    const action = shared && facts.remainingTens === 1 ? "exchange" : "share";
    return output.say[0] === divisionPromptWords(facts, proposal.show, action).join(" ") && output.board.length === Number(proposal.show);
  }
  const child = readTarget(proposal.childAction);
  if (child) {
    const words = child.objectId === SHARE_OBJECT
      ? divisionWords(facts, { step: facts.remainingTens === 1 ? "div_guide_exchange" : "div_connect_share", ...(facts.remainingTens === 1 ? { fromShare: true as const } : {}) }, false)
      : divisionWords(facts, { step: "div_connect_exchange" }, false);
    return !proposal.show && !!words && output.say[0] === words.join(" ") && output.board.length === 1;
  }
  const expectedBoards = Number(proposal.show) + Number(!shared) + Number(facts.remainingTens > 0);
  return output.say[0] === divisionDemoWords(facts, proposal.show, shared).join(" ") && output.board.length === expectedBoards;
}
